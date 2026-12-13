"""Feature F: a project's weekly allocation reaches the daily plan as a task budget. Additive: no budget, no change."""
from __future__ import annotations

import pytest
from pydantic import ValidationError

from app.models.requests import PlannerConstraintInput
from app.services.scheduler import solve_plan
from app.services.time_utils import prepare_intervals

AUTH = {"Authorization": "Bearer test-token-with-more-than-32-characters"}


def _task(task_id, minutes, priority="MEDIUM"):
    return {"id": task_id, "title": task_id.title(), "durationMinutes": minutes, "priority": priority, "dueDate": None}


def _solve(payload):
    request = PlannerConstraintInput.model_validate(payload)
    return solve_plan(request, prepare_intervals(request).placement_free)


def test_a_budget_caps_the_minutes_its_tasks_take(payload):
    payload["flexibleTasks"] = [_task("a", 60, "HIGH"), _task("b", 60, "HIGH"), _task("c", 60, "LOW")]
    payload["taskBudgets"] = [{"id": "budget-1", "taskIds": ["a", "b"], "maxMinutes": 60}]
    result = _solve(payload)
    # Eight free hours fit everything; the budget lets only one of a and b in, and c (outside it) is placed.
    assert len(result.scheduled_task_ids & {"a", "b"}) == 1 and "c" in result.scheduled_task_ids


def test_a_zero_budget_places_none_of_its_tasks(payload):
    payload["flexibleTasks"] = [_task("a", 30), _task("b", 30)]
    payload["taskBudgets"] = [{"id": "budget-1", "taskIds": ["a"], "maxMinutes": 0}]
    assert _solve(payload).scheduled_task_ids == {"b"}


def test_without_budgets_the_plan_is_unchanged(payload):
    payload["flexibleTasks"] = [_task("a", 60), _task("b", 60)]
    before = _solve(payload)
    payload["taskBudgets"] = []
    after = _solve(payload)
    assert before.segments == after.segments and before.scheduled_task_ids == {"a", "b"}


def test_a_budget_large_enough_changes_nothing(payload):
    payload["flexibleTasks"] = [_task("a", 60), _task("b", 60)]
    before = _solve(payload)
    payload["taskBudgets"] = [{"id": "budget-1", "taskIds": ["a", "b"], "maxMinutes": 600}]
    assert _solve(payload).segments == before.segments


MORNING = {"windowStart": "2026-06-01T09:00:00Z", "windowEnd": "2026-06-01T13:00:00Z"}
AFTERNOON = {"windowStart": "2026-06-01T13:00:00Z", "windowEnd": "2026-06-01T17:00:00Z"}


def test_windowed_budgets_cap_each_window_on_its_own(payload):
    # One budget per window (a plan across two allocation weeks): an hour in each, never two hours in one.
    payload["flexibleTasks"] = [_task("a", 60, "HIGH"), _task("b", 60, "HIGH"), _task("c", 60, "HIGH")]
    payload["taskBudgets"] = [
        {"id": "week-1", "taskIds": ["a", "b", "c"], "maxMinutes": 60, **MORNING},
        {"id": "week-2", "taskIds": ["a", "b", "c"], "maxMinutes": 60, **AFTERNOON},
    ]
    result = _solve(payload)
    starts = sorted(segment.start_minute % 1440 for segment in result.segments)
    assert len(result.scheduled_task_ids) == 2
    assert sum(1 for start in starts if 9 * 60 <= start < 13 * 60) == 1 and sum(1 for start in starts if 13 * 60 <= start < 17 * 60) == 1


def test_a_window_counts_only_sessions_starting_inside_it(payload):
    # A zero budget for the morning still lets both tasks into the afternoon.
    payload["flexibleTasks"] = [_task("a", 60), _task("b", 60)]
    payload["taskBudgets"] = [{"id": "week-1", "taskIds": ["a", "b"], "maxMinutes": 0, **MORNING}]
    result = _solve(payload)
    assert result.scheduled_task_ids == {"a", "b"}
    assert all(segment.start_minute % 1440 >= 13 * 60 for segment in result.segments)


def test_a_full_window_is_named_as_the_reason(client, payload):
    payload["flexibleTasks"] = [_task("a", 60, "HIGH"), _task("b", 60, "HIGH"), _task("c", 60, "LOW")]
    payload["taskBudgets"] = [
        {"id": "week-1", "taskIds": ["a", "b", "c"], "maxMinutes": 60, **MORNING},
        {"id": "week-2", "taskIds": ["a", "b", "c"], "maxMinutes": 60, **AFTERNOON},
    ]
    body = client.post("/v1/plans/generate", json=payload, headers=AUTH).json()
    assert [item["reasonCode"] for item in body["unscheduledTasks"]] == ["WEEKLY_ALLOCATION_REACHED"]
    assert any(item["code"] == "WEEKLY_ALLOCATION_KEPT" and "each week" in item["message"] for item in body["explanations"])


@pytest.mark.parametrize("budgets", [
    [{"id": "x", "taskIds": ["missing"], "maxMinutes": 60}],
    [{"id": "x", "taskIds": ["a"], "maxMinutes": 60, **MORNING}, {"id": "y", "taskIds": ["a"], "maxMinutes": 60, "windowStart": "2026-06-01T12:00:00Z", "windowEnd": "2026-06-01T14:00:00Z"}],
    [{"id": "x", "taskIds": ["a"], "maxMinutes": 60}, {"id": "y", "taskIds": ["a"], "maxMinutes": 60, **MORNING}],
    [{"id": "x", "taskIds": ["a"], "maxMinutes": 60, "windowStart": "2026-06-01T09:00:00Z"}],
    [{"id": "x", "taskIds": ["a"], "maxMinutes": 60, "windowStart": "2026-06-01T13:00:00Z", "windowEnd": "2026-06-01T09:00:00Z"}],
    [{"id": "x", "taskIds": ["a"], "maxMinutes": 60, "windowStart": "2026-06-01T09:00:30Z", "windowEnd": "2026-06-01T13:00:00Z"}],
    [{"id": "x", "taskIds": ["a"], "maxMinutes": 60}, {"id": "y", "taskIds": ["a"], "maxMinutes": 60}],
    [{"id": "x", "taskIds": ["a"], "maxMinutes": 60}, {"id": "x", "taskIds": ["b"], "maxMinutes": 60}],
    [{"id": "x", "taskIds": [], "maxMinutes": 60}],
    [{"id": "x", "taskIds": ["a"], "maxMinutes": -1}],
    [{"id": "x", "taskIds": ["a"], "maxMinutes": 60, "projectName": "Leaks a name"}],
])
def test_malformed_budgets_are_refused(payload, budgets):
    payload["flexibleTasks"] = [_task("a", 60), _task("b", 60)]
    payload["taskBudgets"] = budgets
    with pytest.raises(ValidationError):
        PlannerConstraintInput.model_validate(payload)


def test_the_proposal_says_why_a_task_was_left_out_and_what_was_kept(client, payload):
    payload["flexibleTasks"] = [_task("a", 60, "HIGH"), _task("b", 60, "LOW")]
    payload["taskBudgets"] = [{"id": "budget-1", "taskIds": ["a", "b"], "maxMinutes": 60}]
    response = client.post("/v1/plans/generate", json=payload, headers=AUTH)
    assert response.status_code == 200
    body = response.json()
    assert [item["taskId"] for item in body["proposedActivities"]] == ["a"]
    assert body["unscheduledTasks"] == [{"taskId": "b", "reasonCode": "WEEKLY_ALLOCATION_REACHED", "reason": "Its project's time allocated for this week is already used by this plan or your calendar."}]
    assert any(item["code"] == "WEEKLY_ALLOCATION_KEPT" for item in body["explanations"])
