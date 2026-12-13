"""What-if interpretation (PR 3, Feature B): rules, grounding of a model's answer, and the endpoint contract."""
from __future__ import annotations

import pytest

from app.scenario.interpret import ground, parse_model_reply
from app.scenario.rules import DEFAULT_WEEKS, interpret, read, stated_minutes, stated_weeks
from conftest import AUTH, ProviderError, say


@pytest.mark.parametrize(("text", "title", "minutes", "weeks"), [
    ("What if I spend 10 hours a week learning AI?", "Learning AI", 600, None),
    ("What if I spend two hours daily preparing for interviews?", "Preparing for interviews", 840, None),
    ("What if I exercise five days a week for 45 minutes?", "Exercise", 225, None),
    ("Can I study Spanish 30 minutes every day for 3 months?", "Study Spanish", 210, 12),
    ("What if I do 1.5 hours per weekday of guitar practice", "Guitar practice", 450, None),
    ("What if I start a side project 6 hours a week for 8 weeks", "Side project", 360, 8),
])
def test_the_rules_read_what_was_written(text, title, minutes, weeks):
    reading = read(text)
    assert (reading.title, reading.minutes_per_week, reading.weeks) == (title, minutes, weeks)


def test_the_rules_ask_instead_of_guessing():
    assert read("What if I exercise five days a week?").questions == ["How long each time?"]
    assert read("What if I start a new side project?").questions == ["How many hours a week would it take?"]
    result = interpret("What if I start a new side project?")
    assert result["commitments"] == [{"title": "New side project", "minutesPerWeek": None, "weeks": DEFAULT_WEEKS, "weeksStated": False}]
    assert any("12 weeks until you change it" in question for question in result["questions"])


def test_stated_amounts_are_the_only_ones_a_model_may_keep():
    assert stated_minutes("two hours daily") == {120, 840}
    assert stated_minutes("45 minutes five days a week") == {45, 225}
    assert stated_minutes("learn AI") == set()
    assert stated_weeks("for 2 months") == {8}


def test_the_model_answer_is_grounded_in_the_text():
    reply = parse_model_reply('{"commitments": [{"title": "Learn AI", "minutesPerWeek": 600, "weeks": 26}, {"title": "Gym", "minutesPerWeek": 300, "weeks": null}], "questions": []}')
    result = ground(reply, "What if I spend 10 hours a week learning AI and go to the gym?")
    assert result["commitments"][0] == {"title": "Learn AI", "minutesPerWeek": 600, "weeks": DEFAULT_WEEKS, "weeksStated": False}
    # 300 minutes was never stated: dropped and asked for, never shown as the person's.
    assert result["commitments"][1]["minutesPerWeek"] is None
    assert "How many hours a week would “Gym” take?" in result["questions"]


def test_an_invented_shape_is_refused():
    assert parse_model_reply("It would take about ten hours.") is None
    assert parse_model_reply('{"commitments": [], "questions": []}') is None
    assert parse_model_reply('{"commitments": [{"title": "x", "minutesPerWeek": 60, "userId": "u1"}]}') is None


def body(**overrides):
    return {"schemaVersion": 1, "text": "What if I spend 10 hours a week learning AI?", "useModel": False, **overrides}


def test_the_endpoint_needs_the_service_token(client):
    assert client.post("/v1/scenario/interpret", json=body()).status_code == 401


def test_without_a_model_the_rules_answer(client):
    result = client.post("/v1/scenario/interpret", headers=AUTH, json=body()).json()
    assert (result["source"], result["fallbackReason"], result["promptVersion"]) == ("rules", None, "scenario-v1")
    assert result["commitments"][0]["minutesPerWeek"] == 600


def test_the_model_answers_grounded(client, scripted):
    provider = scripted([say('{"commitments": [{"title": "Learning AI", "minutesPerWeek": 600, "weeks": null}], "questions": []}')])
    result = client.post("/v1/scenario/interpret", headers=AUTH, json=body(useModel=True, expectedProvider="ollama")).json()
    assert result["source"] == "model" and result["commitments"][0]["minutesPerWeek"] == 600
    assert "<question>\nWhat if I spend 10 hours a week learning AI?\n</question>" in provider.calls[0]["messages"][0]["content"]


@pytest.mark.parametrize(("script", "reason"), [([ProviderError("TIMEOUT")], "MODEL_UNAVAILABLE"), ([say("You could fit it in.")], "MODEL_INVALID")])
def test_a_failing_model_falls_back_to_the_rules(client, scripted, script, reason):
    scripted(script)
    result = client.post("/v1/scenario/interpret", headers=AUTH, json=body(useModel=True, expectedProvider="ollama")).json()
    assert (result["source"], result["fallbackReason"]) == ("rules", reason)


def test_the_provider_the_person_was_told_about_is_required(client, scripted):
    scripted([])
    result = client.post("/v1/scenario/interpret", headers=AUTH, json=body(useModel=True, expectedProvider="gemini")).json()
    assert result == {"action": "error", "kind": "configuration", "code": "AI_PROVIDER_MISMATCH"}


@pytest.mark.parametrize("extra", [{"userId": "u1"}, {"goals": []}, {"text": "x" * 501}])
def test_identity_and_records_never_ride_in(client, extra):
    assert client.post("/v1/scenario/interpret", headers=AUTH, json=body(**extra)).status_code == 422
