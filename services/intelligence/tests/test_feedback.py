"""Phase 6: preference proposals from planning outcomes, and their endpoint contract."""
from __future__ import annotations

from typing import Any

import pytest

from app.feedback.proposals import model, propose
from conftest import AUTH


def hours(**counts: tuple[int, int]) -> list[dict[str, int]]:
    """hours(h19=(kept, deselected), ...)"""
    return [{"hour": int(name[1:]), "kept": kept, "deselected": deselected} for name, (kept, deselected) in counts.items()]


def test_rules_are_published():
    current = model()
    assert current.version == "proposals-v2" and set(current.day_parts) == {"morning", "evening"}
    assert current.freshness_days == 14 and current.high_at_multiple == 2


def test_removing_evening_sessions_while_keeping_others_proposes_ending_the_day_earlier():
    result = propose(hours(h19=(1, 4), h20=(0, 2), h10=(4, 1)), [])
    assert [p["key"] for p in result["proposals"]] == ["avoid_day_part:evening"]
    proposal = result["proposals"][0]
    assert proposal["change"] == {"field": "endTime", "value": "17:00"}
    assert proposal["evidence"] == {"proposedInPart": 7, "deselectedInPart": 6, "proposedOutside": 5, "deselectedOutside": 1}


def test_morning_rule_moves_the_start():
    result = propose(hours(h7=(0, 6), h14=(3, 0)), [])
    assert result["proposals"][0]["change"] == {"field": "startTime", "value": "12:00"}


@pytest.mark.parametrize("rows,why", [
    (hours(h19=(1, 4)), "too few sessions outside the part to compare"),
    (hours(h19=(0, 5), h10=(3, 0)), "too few sessions in the part"),
    (hours(h19=(3, 4), h10=(4, 0)), "evening not mostly removed"),
    (hours(h19=(0, 7), h10=(1, 3)), "everything removed: not about time of day"),
    ([], "no evidence"),
])
def test_no_proposal_without_clear_evidence(rows, why):
    assert propose(rows, [])["proposals"] == [], why


def test_a_recent_decision_suppresses_the_proposal():
    assert propose(hours(h19=(0, 7), h10=(5, 0)), ["avoid_day_part:evening"])["proposals"] == []


def body(**overrides: Any) -> dict[str, Any]:
    payload: dict[str, Any] = {"schemaVersion": 1, "sessionsByHour": hours(h19=(0, 7), h10=(5, 0)), "suppressed": []}
    payload.update(overrides)
    return payload


def test_endpoint_requires_the_service_token(client, monkeypatch):
    assert client.post("/v1/feedback/proposals", json=body()).status_code == 401
    monkeypatch.setenv("INTELLIGENCE_SERVICE_TOKEN", "")
    assert client.post("/v1/feedback/proposals", headers=AUTH, json=body()).status_code == 503


def test_endpoint_proposes(client):
    response = client.post("/v1/feedback/proposals", headers=AUTH, json=body())
    assert response.status_code == 200 and response.json()["proposals"][0]["dayPart"] == "evening"


@pytest.mark.parametrize("mutate", [
    lambda b: b.update(userId="user-1"),
    lambda b: b["sessionsByHour"][0].update(taskId="t1"),
    lambda b: b["sessionsByHour"].append({"hour": 19, "kept": 1, "deselected": 0}),
    lambda b: b["sessionsByHour"][0].update(hour=24),
    lambda b: b["sessionsByHour"][0].update(kept=-1),
    lambda b: b.update(suppressed=["anything"]),
])
def test_endpoint_refuses_identity_and_malformed_counts(client, mutate):
    payload = body()
    mutate(payload)
    response = client.post("/v1/feedback/proposals", headers=AUTH, json=payload)
    assert response.status_code == 422 and "user-1" not in response.text


# ---------------------------------------------------------------- PR 3 (E8): freshness, confidence, focus, habits


def test_day_part_proposal_carries_a_confidence_label_and_respects_freshness():
    rows = hours(h19=(0, 7), h10=(5, 0))
    assert propose(rows, [])["proposals"][0]["confidence"] == "medium"
    assert propose(hours(h19=(0, 12), h10=(5, 0)), [])["proposals"][0]["confidence"] == "high"
    assert propose(rows, [], sessions_latest_days_ago=14)["proposals"], "two weeks old is still fresh"
    assert propose(rows, [], sessions_latest_days_ago=15)["proposals"] == [], "stale evidence proposes nothing"


def focus(current: int, *minutes: int, days_ago: int = 1) -> dict[str, Any]:
    return {"currentMinutes": current, "sessions": [{"plannedMinutes": 50, "focusedMinutes": value, "daysAgo": days_ago + index} for index, value in enumerate(minutes)]}


def test_consistent_shorter_focus_sessions_propose_a_shorter_planned_length():
    result = propose([], [], focus=focus(50, 25, 28, 30, 24, 26, 35))
    [proposal] = result["proposals"]
    assert proposal["key"] == "focus_length" and proposal["change"] == {"field": "focusSessionMinutes", "value": 25}
    assert proposal["evidence"]["sessions"] == 6 and proposal["evidence"]["currentMinutes"] == 50 and proposal["evidence"]["latestDaysAgo"] == 1
    assert proposal["confidence"] == "medium"


@pytest.mark.parametrize("evidence,why", [
    (focus(50, 25, 28, 30, 24, 26), "fewer than six sessions"),
    (focus(50, 10, 90, 30, 60, 15, 120), "lengths too scattered to say"),
    (focus(30, 25, 28, 30, 24, 26, 35), "already close to the current length"),
    (focus(50, 25, 28, 30, 24, 26, 35, days_ago=15), "newest session older than two weeks"),
])
def test_no_focus_proposal_without_clear_fresh_evidence(evidence, why):
    assert propose([], [], focus=evidence)["proposals"] == [], why


def test_focus_proposal_is_clamped_and_suppressible():
    assert propose([], [], focus=focus(50, 5, 6, 7, 8, 5, 6))["proposals"][0]["change"]["value"] == 15
    assert propose([], ["focus_length"], focus=focus(50, 25, 28, 30, 24, 26, 35))["proposals"] == []


def habit(ref: str, weekdays: list[int], counts: dict[int, tuple[int, int]], latest: int | None = 0) -> dict[str, Any]:
    return {"ref": ref, "weekdays": weekdays, "byWeekday": [{"weekday": day, "scheduled": s, "done": d} for day, (s, d) in counts.items()], "latestDaysAgo": latest}


DAILY_SKIPS_SATURDAY = habit("h1", [1, 2, 3, 4, 5, 6, 7], {1: (8, 7), 2: (8, 7), 3: (8, 6), 4: (8, 7), 5: (8, 6), 6: (8, 1), 7: (8, 6)})


def test_a_weekday_the_habit_is_almost_never_done_on_is_proposed_for_removal():
    [proposal] = propose([], [], habits=[DAILY_SKIPS_SATURDAY])["proposals"]
    assert proposal["key"] == "habit_weekday:h1:6" and proposal["habitRef"] == "h1" and proposal["weekday"] == 6
    assert proposal["change"] == {"field": "weekdays", "value": [1, 2, 3, 4, 5, 7]}
    assert proposal["evidence"] == {"scheduledOnDay": 8, "doneOnDay": 1, "scheduledOtherDays": 48, "doneOtherDays": 39}
    assert proposal["confidence"] == "high"


@pytest.mark.parametrize("evidence,why", [
    (habit("h1", [1, 3], {1: (3, 0), 3: (9, 9)}), "too few scheduled Mondays"),
    (habit("h1", [1, 3], {1: (8, 3), 3: (8, 8)}), "Mondays done too often to call it a pattern"),
    (habit("h1", [1, 3], {1: (8, 0), 3: (8, 3)}), "other days mostly skipped too: not about the weekday"),
    (habit("h1", [1], {1: (8, 0)}), "a one-day habit has nothing to compare"),
    ({**DAILY_SKIPS_SATURDAY, "latestDaysAgo": 30}, "no check-in for a month: stale"),
])
def test_no_habit_proposal_without_clear_fresh_evidence(evidence, why):
    assert propose([], [], habits=[evidence])["proposals"] == [], why


def test_habit_proposal_is_suppressible_per_weekday():
    assert propose([], ["habit_weekday:h1:6"], habits=[DAILY_SKIPS_SATURDAY])["proposals"] == []


def test_endpoint_accepts_focus_and_habit_evidence(client):
    payload = body(sessionsByHour=[], focus=focus(50, 25, 28, 30, 24, 26, 35), habits=[DAILY_SKIPS_SATURDAY], suppressed=["focus_length"])
    response = client.post("/v1/feedback/proposals", headers=AUTH, json=payload)
    assert response.status_code == 200
    assert [p["kind"] for p in response.json()["proposals"]] == ["HABIT_WEEKDAY"]


@pytest.mark.parametrize("mutate", [
    lambda b: b["habits"][0].update(habitId="cuid123"),
    lambda b: b["habits"][0].update(title="Walk"),
    lambda b: b["habits"][0].update(ref="habit-1"),
    lambda b: b["habits"][0]["byWeekday"][0].update(done=99),
    lambda b: b["habits"].append(dict(b["habits"][0])),
    lambda b: b["focus"]["sessions"][0].update(taskId="t1"),
    lambda b: b["focus"].update(currentMinutes=5),
    lambda b: b.update(suppressed=["habit_weekday:cuid123:6"]),
])
def test_endpoint_refuses_ids_titles_and_malformed_evidence(client, mutate):
    payload = body(focus=focus(50, 25, 28, 30, 24, 26, 35), habits=[DAILY_SKIPS_SATURDAY])
    mutate(payload)
    assert client.post("/v1/feedback/proposals", headers=AUTH, json=payload).status_code == 422
