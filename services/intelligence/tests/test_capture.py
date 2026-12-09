"""Capture interpretation (PR 2, Feature A): rules, grounding of a model's answer, and the endpoint contract."""
from __future__ import annotations

from datetime import date

import pytest

from app.capture.interpret import ground, parse_model_reply
from app.capture.rules import interpret, mentions
from conftest import AUTH, ProviderError, say

WEDNESDAY = date(2026, 12, 9)


@pytest.mark.parametrize(("text", "kind", "values"), [
    ("Finish my portfolio by Friday.", "TASK", {"title": "Finish my portfolio", "dueDate": "2026-12-11"}),
    ("Learn Spanish.", "GOAL", {"title": "Learn Spanish"}),
    ("Call my parents tomorrow.", "TASK", {"title": "Call my parents", "dueDate": "2026-12-10"}),
    ("Exercise four times a week.", "HABIT", {"title": "Exercise", "frequency": "SELECTED_DAYS", "weekdays": [], "timesPerWeek": 4}),
    ("Plan a vacation in December.", "PROJECT", {"name": "Plan a vacation", "targetDate": "2026-12-31"}),
    ("I have an idea for a startup.", "NOTE", {"title": "I have an idea for a startup", "body": "I have an idea for a startup."}),
    ("Prepare for my next interview.", "PROJECT", {"name": "Prepare for my next interview"}),
    ("Remind me to call mom tomorrow at 6pm", "REMINDER", {"title": "Call mom", "date": "2026-12-10", "time": "18:00"}),
    ("Dinner with Sam on Dec 20 at 8pm until 10pm", "CALENDAR_EVENT", {"title": "Dinner with Sam", "date": "2026-12-20", "startTime": "20:00", "endTime": "22:00"}),
    ("Gym every Monday and Thursday", "HABIT", {"title": "Gym", "frequency": "SELECTED_DAYS", "weekdays": [1, 4]}),
    ("Write the report, 2 hours, urgent", "TASK", {"title": "Write the report", "estimatedDurationMinutes": 120, "priority": "HIGH"}),
    ("Submit taxes by the 20th", "TASK", {"title": "Submit taxes", "dueDate": "2026-12-20"}),
])
def test_the_rules_read_what_was_written(text, kind, values):
    result = interpret(text, WEDNESDAY)
    assert (result["kind"], result["values"]) == (kind, values)


def test_the_rules_ask_instead_of_guessing():
    assert interpret("Exercise four times a week.", WEDNESDAY)["questions"] == ["Which 4 days of the week?"]
    assert interpret("Remind me to pay rent", WEDNESDAY)["questions"] == ["When should I remind you? Give a day and a time."]
    assert interpret("Dentist appointment Friday at 3pm", WEDNESDAY)["questions"] == ["When does it end?"]


def test_mentions_resolve_on_the_persons_clock():
    stated = mentions("next Friday at 7:30 pm for 45 minutes, urgent", WEDNESDAY)
    assert stated.dates == [date(2026, 12, 18)] and stated.times == ["19:30"] and stated.durations == [45] and stated.priority == "HIGH"
    assert mentions("in 3 days", WEDNESDAY).dates == [date(2026, 12, 12)]
    assert mentions("by the 5th", WEDNESDAY).dates == [date(2027, 1, 5)]


def test_a_model_detail_the_person_never_stated_is_dropped_and_asked_for():
    suggestion = {"kind": "CALENDAR_EVENT", "values": {"title": "Dentist", "date": "2026-12-11", "startTime": "15:00", "endTime": "16:00"}, "questions": [], "link": None}
    grounded = ground(suggestion, "Dentist appointment Friday at 3pm", WEDNESDAY)
    assert grounded["values"] == {"title": "Dentist", "date": "2026-12-11", "startTime": "15:00"}
    assert grounded["questions"] == ["When does it end?"]
    task = ground({"kind": "TASK", "values": {"title": "Pay rent", "dueDate": "2026-12-15", "priority": "HIGH", "estimatedDurationMinutes": 30}, "questions": [], "link": None}, "Pay rent", WEDNESDAY)
    assert task["values"] == {"title": "Pay rent"}
    habit = ground({"kind": "HABIT", "values": {"title": "Run", "frequency": "SELECTED_DAYS", "weekdays": [1, 3, 5]}, "questions": [], "link": None}, "Run three times a week", WEDNESDAY)
    assert habit["values"]["weekdays"] == [] and habit["questions"] == ["Which 3 days of the week?"]


@pytest.mark.parametrize("reply", [
    "not json",
    '{"kind": "WISH", "values": {"title": "x"}}',
    '{"kind": "TASK", "values": {"title": "x", "userId": "u1"}}',
    '{"kind": "TASK", "values": {"title": ""}}',
    '{"kind": "HABIT", "values": {"title": "x", "frequency": "SELECTED_DAYS", "weekdays": [9]}}',
])
def test_a_reply_out_of_shape_is_refused(reply):
    assert parse_model_reply(reply, {"g1"}) is None


def test_only_the_persons_own_refs_link():
    parsed = parse_model_reply('{"kind": "TASK", "values": {"title": "Study closures"}, "goal": "g9", "project": "p1"}', {"p1"})
    assert parsed == {"kind": "TASK", "values": {"title": "Study closures"}, "questions": [], "link": {"projectRef": "p1"}}


def body(**overrides):
    request = {"schemaVersion": 1, "text": "Finish my portfolio by Friday", "today": "2026-12-09", "useModel": False, "goals": [], "projects": []}
    request.update(overrides)
    return request


def test_the_endpoint_needs_the_service_token(client):
    assert client.post("/v1/capture/interpret", json=body()).status_code == 401


def test_without_a_model_the_rules_answer(client):
    result = client.post("/v1/capture/interpret", headers=AUTH, json=body()).json()
    assert (result["source"], result["kind"], result["values"], result["fallbackReason"]) == ("rules", "TASK", {"title": "Finish my portfolio", "dueDate": "2026-12-11"}, None)
    assert result["promptVersion"] == "capture-v1"


def test_the_model_answers_grounded(client, scripted):
    provider = scripted([say('{"kind": "TASK", "values": {"title": "Finish the portfolio", "dueDate": "2026-12-11", "priority": "HIGH"}, "questions": [], "project": "p1"}')])
    result = client.post("/v1/capture/interpret", headers=AUTH, json=body(useModel=True, expectedProvider="ollama", projects=[{"ref": "p1", "title": "Portfolio"}])).json()
    assert result["source"] == "model" and result["values"] == {"title": "Finish the portfolio", "dueDate": "2026-12-11"} and result["link"] == {"projectRef": "p1"}
    sent = provider.calls[0]["messages"][0]["content"]
    assert "<capture>\nFinish my portfolio by Friday\n</capture>" in sent and "Today is 2026-12-09, a Wednesday." in sent


@pytest.mark.parametrize(("script", "reason"), [([ProviderError("TIMEOUT")], "MODEL_UNAVAILABLE"), ([say("Sure! It's a task.")], "MODEL_INVALID")])
def test_a_failing_model_falls_back_to_the_rules(client, scripted, script, reason):
    scripted(script)
    result = client.post("/v1/capture/interpret", headers=AUTH, json=body(useModel=True, expectedProvider="ollama")).json()
    assert (result["source"], result["fallbackReason"], result["kind"]) == ("rules", reason, "TASK")


def test_the_provider_the_person_was_told_about_is_required(client, scripted):
    scripted([])
    result = client.post("/v1/capture/interpret", headers=AUTH, json=body(useModel=True, expectedProvider="gemini")).json()
    assert result == {"action": "error", "kind": "configuration", "code": "AI_PROVIDER_MISMATCH"}


@pytest.mark.parametrize("extra", [{"userId": "u1"}, {"goals": [{"ref": "g1", "title": "x", "id": "goal-1"}]}, {"goals": [{"ref": "goal-cuid-123", "title": "x"}]}])
def test_identity_never_rides_in(client, extra):
    assert client.post("/v1/capture/interpret", headers=AUTH, json=body(**extra)).status_code == 422
