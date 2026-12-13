"""Track 1: the plan follows Michael's ranking when every task carries a score,
keeps timed habits free, and explains each placement."""
from __future__ import annotations

from datetime import datetime

import pytest

from app.models.requests import PlannerConstraintInput
from app.services.scheduler import score_weight, solve_plan, uses_priority_scores
from app.services.time_utils import existing_conflicts, prepare_intervals, to_minute

AUTH = {"Authorization": "Bearer test-token-with-more-than-32-characters"}


def _generate(payload):
    request = PlannerConstraintInput.model_validate(payload)
    prepared = prepare_intervals(request)
    return request, solve_plan(request, prepared.placement_free), prepared


def _task(task_id, minutes, priority="MEDIUM", score=None, due=None):
    task = {"id": task_id, "title": task_id.title(), "durationMinutes": minutes, "priority": priority, "dueDate": due}
    if score is not None:
        task["priorityScore"] = score
    return task


def _minute(value: str) -> int:
    return to_minute(datetime.fromisoformat(value))


def test_ranking_scores_replace_the_priority_tier_when_every_task_has_one(payload):
    # One free hour: the tier rule would pick the HIGH task; Michael's ranking puts the other first.
    payload["recurringAvailability"][0]["endLocalTime"] = "10:00"
    payload["flexibleTasks"] = [_task("tier-high", 60, "HIGH", score=40.0), _task("ranked-first", 60, "MEDIUM", score=70)]
    request, result, _ = _generate(payload)
    assert uses_priority_scores(request)
    assert result.scheduled_task_ids == {"ranked-first"}


def test_a_clearly_higher_ranked_task_beats_several_lower_ones(payload):
    # Two free hours fit either the 120-minute task ranked 60 or two 60-minute tasks ranked 50.
    payload["recurringAvailability"][0]["endLocalTime"] = "11:00"
    payload["flexibleTasks"] = [_task("small-a", 60, score=50.0), _task("big", 120, score=60.0), _task("small-b", 60, score=50.0)]
    _, result, _ = _generate(payload)
    assert result.scheduled_task_ids == {"big"}
    assert score_weight(60.0) > 2 * score_weight(50.0)


def test_without_a_score_for_every_task_the_tier_rule_still_applies(payload):
    payload["recurringAvailability"][0]["endLocalTime"] = "10:00"
    payload["flexibleTasks"] = [_task("tier-high", 60, "HIGH"), _task("scored-medium", 60, "MEDIUM", score=90.0)]
    request, result, _ = _generate(payload)
    assert not uses_priority_scores(request)
    assert result.scheduled_task_ids == {"tier-high"}


def test_scored_plans_are_deterministic(payload):
    payload["flexibleTasks"] = [_task(f"task-{i}", 45, score=float(30 + i)) for i in range(6)]
    assert _generate(payload)[1].segments == _generate(payload)[1].segments


def test_a_score_outside_0_to_100_is_refused(payload):
    payload["flexibleTasks"] = [_task("a", 60, score=101)]
    with pytest.raises(ValueError):
        PlannerConstraintInput.model_validate(payload)


def test_timed_habits_are_kept_free_and_are_not_calendar_conflicts(payload):
    payload["recurringAvailability"][0]["endLocalTime"] = "11:00"
    payload["habitBlocks"] = [{"id": "habit:gym:2026-06-01", "startAt": "2026-06-01T09:00:00Z", "endAt": "2026-06-01T10:00:00Z", "timeZone": "UTC"}]
    payload["scheduledActivities"] = [{"id": "standup", "eventType": "COMMITMENT", "schedulingMode": "FIXED", "taskId": None, "title": "Standup",
                                       "startAt": "2026-06-01T09:30:00Z", "endAt": "2026-06-01T09:45:00Z", "timeZone": "UTC"}]
    payload["flexibleTasks"] = [_task("write", 60, score=50.0)]
    request, result, _ = _generate(payload)
    habit_start, habit_end = _minute("2026-06-01T09:00:00+00:00"), _minute("2026-06-01T10:00:00+00:00")
    assert result.segments
    for segment in result.segments:
        assert segment.start_minute >= habit_end or segment.start_minute + segment.duration_minutes <= habit_start
    # The standup overlaps the gym habit, but a habit is not a calendar event: no conflict is reported.
    assert existing_conflicts(request) == []


def test_habit_block_ids_must_be_unique_across_every_interval(payload):
    payload["habitBlocks"] = [{"id": "same", "startAt": "2026-06-01T09:00:00Z", "endAt": "2026-06-01T10:00:00Z", "timeZone": "UTC"}]
    payload["unavailableIntervals"] = [{"id": "same", "startAt": "2026-06-01T12:00:00Z", "endAt": "2026-06-01T13:00:00Z", "timeZone": "UTC"}]
    with pytest.raises(ValueError):
        PlannerConstraintInput.model_validate(payload)


def test_the_proposal_explains_each_placement_and_what_was_kept_free(client, payload):
    payload["flexibleTasks"] = [_task("report", 60, score=72.5, due="2026-06-01"), _task("inbox", 30, score=20.0)]
    payload["habitBlocks"] = [{"id": "habit:gym:2026-06-01", "startAt": "2026-06-01T12:00:00Z", "endAt": "2026-06-01T13:00:00Z", "timeZone": "UTC"}]
    payload["scheduledActivities"] = [{"id": "review", "eventType": "COMMITMENT", "schedulingMode": "FIXED", "taskId": None, "title": "Review",
                                       "startAt": "2026-06-01T15:00:00Z", "endAt": "2026-06-01T16:00:00Z", "timeZone": "UTC"}]
    response = client.post("/v1/plans/generate", json=payload, headers=AUTH)
    assert response.status_code == 200, response.text
    explanations = response.json()["explanations"]
    by_task = {item["taskId"]: item for item in explanations if item["taskId"]}
    assert by_task["report"] == {"taskId": "report", "code": "SCHEDULED_BY_PRIORITY", "message": "Ranked 1 of 2 in Michael's priority order. It finishes before its due date."}
    assert by_task["inbox"]["message"] == "Ranked 2 of 2 in Michael's priority order."
    assert {item["code"] for item in explanations if item["taskId"] is None} == {"COMMITMENTS_KEPT", "HABITS_KEPT_FREE"}


def test_tier_plans_explain_by_priority_and_due_date(client, payload):
    response = client.post("/v1/plans/generate", json=payload, headers=AUTH)
    assert response.status_code == 200, response.text
    assert response.json()["explanations"] == [{"taskId": "task-1", "code": "SCHEDULED_BY_PRIORITY", "message": "Ranked 1 of 1 by priority (high) and due date."}]
