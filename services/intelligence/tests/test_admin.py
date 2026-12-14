"""Model routing, failover, usage counting and the admin console's endpoints."""
from __future__ import annotations

import json

import pytest

from app.orchestration import routing
from app.prompts.michael import MICHAEL
from app.prompts.registry import trace_fields
from app.providers.base import ProviderError, ProviderResponse
from app.providers.gemini import provider_error_for_status
from app.providers.metered import USAGE_HEADER
from conftest import AUTH, LIFESTYLE_TOOLS, call, say, start_body
from conftest import drive as drive_turn

ROUTING = {"general": "big-model", "planning": "plan-model", "quick": "small-model", "fallback": "spare-model"}


def drive(client, body, results=None):
    """The final step of a turn whose tools answer from `results`."""
    final, _ = drive_turn(client, body, lambda tool: {"status": "completed", "modelResult": (results or {}).get(tool["name"], {})})
    return final


# ---------------------------------------------------------------- routes

@pytest.mark.parametrize("message,route", [
    ("Plan my week", "planning"), ("Plan my month", "planning"), ("When should I study?", "planning"), ("Create a routine for tomorrow", "planning"),
    ("Add milk to my tasks", "quick"), ("Remind me to call Asha at 5", "quick"), ("Hey Michael, can you please create a habit for reading", "quick"),
    ("What tasks do I have?", "general"), ("How was my week?", "general"), ("I want to add more structure to my life", "general"),
])
def test_a_message_gets_one_route(message, route):
    assert routing.route_for(message) == route


def test_a_long_request_is_not_a_quick_one():
    assert routing.route_for("Add " + "a very detailed list of things " * 10) == "general"


def test_a_model_of_another_provider_is_ignored():
    assert routing.model_for("ollama", "qwen2.5", "gemini-3.8-flash") == "qwen2.5"
    assert routing.model_for("gemini", "gemini-3.8-flash", "qwen2.5") == "gemini-3.8-flash"
    assert routing.model_for("gemini", "gemini-3.8-flash", "gemini-3.8-pro") == "gemini-3.8-pro"
    assert routing.model_for("gemini", "gemini-3.8-flash", None) == "gemini-3.8-flash"


# ---------------------------------------------------------------- a routed turn

@pytest.mark.parametrize("message,model,route", [("What tasks do I have?", "big-model", "general"), ("Add milk to my tasks", "small-model", "quick")])
def test_a_turn_runs_on_its_routes_model_and_says_so(client, scripted, message, model, route):
    provider = scripted([say("You have none.", {"inputTokens": 9, "outputTokens": 3})])
    final = drive(client, start_body(message, routing=ROUTING))
    assert [c["model"] for c in provider.calls] == [model]
    assert final["trace"]["model"] == model and final["trace"]["route"] == route and final["trace"]["failover"] is False


def test_without_a_routing_nothing_changes(client, scripted):
    provider = scripted([say("You have none.")])
    final = drive(client, start_body())
    assert provider.calls[0]["model"] == "qwen2.5"
    assert "route" not in final["trace"] and "failover" not in final["trace"]


def test_a_routed_turn_keeps_its_model_across_tool_steps(client, scripted):
    provider = scripted([call(("get_my_tasks", {})), say("No tasks yet.")])
    final = drive(client, start_body(routing=ROUTING), {"get_my_tasks": {"tasks": []}})
    assert final["message"] == "No tasks yet."
    assert [c["model"] for c in provider.calls] == ["big-model", "big-model"]


@pytest.mark.parametrize("code", ["RATE_LIMITED", "UNAVAILABLE", "MODEL_NOT_FOUND"])
def test_a_model_that_is_down_fails_over_once(client, scripted, code):
    provider = scripted([ProviderError(code), call(("get_my_tasks", {})), say("No tasks yet.")])
    final = drive(client, start_body(routing=ROUTING), {"get_my_tasks": {"tasks": []}})
    # The tool exchange continues on the model that started it.
    assert [c["model"] for c in provider.calls] == ["big-model", "spare-model", "spare-model"]
    assert final["trace"]["failover"] is True and final["trace"]["model"] == "spare-model"


def test_the_fallback_is_tried_only_once(client, scripted):
    scripted([ProviderError("UNAVAILABLE"), ProviderError("UNAVAILABLE")])
    step = client.post("/v1/agent/step", headers=AUTH, json=start_body(routing=ROUTING)).json()
    assert step == {"action": "error", "kind": "provider", "code": "UNAVAILABLE"}


@pytest.mark.parametrize("code", ["ACCESS_DENIED", "INVALID_RESPONSE", "TIMEOUT"])
def test_a_refusal_or_a_bad_answer_does_not_fail_over(client, scripted, code):
    provider = scripted([ProviderError(code)])
    step = client.post("/v1/agent/step", headers=AUTH, json=start_body(routing=ROUTING)).json()
    assert step["action"] == "error" and step["code"] == code and len(provider.calls) == 1


def test_each_model_keeps_its_own_generation_settings(client, scripted):
    provider = scripted([ProviderError("UNAVAILABLE"), say("You have none.")])
    options = {"big-model": {"temperature": 0.5, "maxOutputTokens": 800}}
    drive(client, start_body(routing={**ROUTING, "options": options}))
    assert provider.calls[0]["options"] == options["big-model"] and "options" not in provider.calls[1]


def test_generation_settings_reach_each_provider():
    from app.providers.gemini import GENERATION_CONFIG, generation_config
    from app.providers.ollama import OllamaProvider
    options = {"temperature": 0.5, "maxOutputTokens": 800}
    assert generation_config(None) == GENERATION_CONFIG and generation_config(options) == {"max_output_tokens": 800, "temperature": 0.5}
    local = OllamaProvider("http://127.0.0.1:1", context_window=8_192)
    assert local._options_for(options) == {"temperature": 0.5, "num_predict": 800, "num_ctx": 8_192} and local._options_for(None)["num_predict"] == 1_200


def test_no_fallback_means_no_failover(client, scripted):
    scripted([ProviderError("UNAVAILABLE")])
    step = client.post("/v1/agent/step", headers=AUTH, json=start_body(routing={**ROUTING, "fallback": None})).json()
    assert step["code"] == "UNAVAILABLE"


@pytest.mark.parametrize("bad", [{"general": "two words"}, {"general": "x" * 120}, {"timeoutMs": 1_000}, {"timeoutMs": 90_000}, {"provider": "gemini"}, {"options": {"m": {"temperature": 2, "maxOutputTokens": 800}}}])
def test_a_routing_names_models_and_a_bounded_timeout_only(client, scripted, bad):
    scripted([say("hi")])
    assert client.post("/v1/agent/step", headers=AUTH, json=start_body(routing=bad)).status_code == 422


def test_a_retired_gemini_model_is_one_another_may_replace():
    assert provider_error_for_status(404, {"error": {"status": "NOT_FOUND"}}).code == "MODEL_NOT_FOUND"


# ---------------------------------------------------------------- one-shot calls report their use in a header

def _classify(**extra):
    return {"schemaVersion": 1, "product": "lifestyle", "record": {"title": "Run"}, "expectedProvider": "ollama", "dataUseAcknowledged": True, **extra}


def test_a_suggestion_uses_the_quick_model_and_reports_its_use(client, scripted):
    provider = scripted([say('{"categoryKey": null, "confidence": 0}', {"inputTokens": 40, "outputTokens": 6})])
    response = client.post("/v1/tasks/classify", headers=AUTH, json=_classify(model="small-model"))
    assert provider.calls[0]["model"] == "small-model"
    used = json.loads(response.headers[USAGE_HEADER])
    assert used["model"] == "small-model" and used["inputTokens"] == 40 and used["outputTokens"] == 6 and used["calls"] == 1 and used["failure"] is None and used["promptVersion"].startswith("classify")
    # The body is the contract it always was.
    assert set(response.json()) == {"action", "categoryKey", "confidence", "sourceRef"}


def test_a_failed_one_shot_call_still_reports(client, scripted):
    scripted([ProviderError("RATE_LIMITED")])
    response = client.post("/v1/tasks/classify", headers=AUTH, json=_classify())
    assert response.json()["code"] == "RATE_LIMITED" and json.loads(response.headers[USAGE_HEADER])["failure"] == "RATE_LIMITED"


def test_captures_and_what_ifs_report_only_when_a_model_ran(client, scripted):
    provider = scripted([say("{}", {"inputTokens": 5, "outputTokens": 1}), say("{}")])
    capture = {"schemaVersion": 1, "text": "Buy milk", "today": "2026-12-14", "useModel": True, "expectedProvider": "ollama", "model": "small-model"}
    assert json.loads(client.post("/v1/capture/interpret", headers=AUTH, json=capture).headers[USAGE_HEADER])["inputTokens"] == 5
    scenario = {"schemaVersion": 1, "text": "What if I run 2 hours a week?", "useModel": True, "expectedProvider": "ollama"}
    assert USAGE_HEADER in client.post("/v1/scenario/interpret", headers=AUTH, json=scenario).headers
    assert [c["model"] for c in provider.calls] == ["small-model", "qwen2.5"]
    assert USAGE_HEADER not in client.post("/v1/capture/interpret", headers=AUTH, json={**capture, "useModel": False}).headers


# ---------------------------------------------------------------- the console's endpoints

ADMIN = [("GET", "/v1/admin/about", None), ("POST", "/v1/admin/preview", {}), ("POST", "/v1/admin/try", {}), ("POST", "/v1/admin/evaluate", {})]


@pytest.mark.parametrize("method,path,body", ADMIN)
def test_the_admin_endpoints_need_the_service_token(client, method, path, body):
    send = client.get if method == "GET" else client.post
    assert send(path, **({} if body is None else {"json": body})).status_code == 401


def test_about_lists_the_live_prompts_without_work_or_secrets(client):
    body = client.get("/v1/admin/about", headers=AUTH).json()
    assert body["provider"] == "ollama" and body["guards"] == ["figures", "times", "save_claims"]
    michael = next(p for p in body["prompts"] if p["name"] == "michael")
    assert michael["promptVersion"] == MICHAEL.version and michael["promptDigest"] == trace_fields(MICHAEL)["promptDigest"]
    assert {"identity", "readOnly", "concise"} <= {entry["key"] for entry in michael["entries"]}
    assert "organizationMemory" not in {entry["key"] for entry in michael["entries"]}
    assert "test-token" not in json.dumps(body) and "WorkOS for the single organization" not in json.dumps(body)


def _preview(message: str, **extra):
    return {"schemaVersion": 1, "message": message, "allowedTools": LIFESTYLE_TOOLS, **extra}


def test_preview_says_how_a_message_would_be_handled_without_a_model(client, scripted):
    provider = scripted([])
    body = client.post("/v1/admin/preview", headers=AUTH, json=_preview("Plan my week", routing=ROUTING)).json()
    assert body["route"] == "planning" and body["model"] == "plan-model" and body["intents"]["planning"] is True
    assert "prepare_schedule_proposal" in body["lookups"] and len(body["planDates"]) == 2 and body["estimatedInputTokens"] > 1_000
    assert body["reply"] is None and provider.calls == []


@pytest.mark.parametrize("reply,outcome", [
    ("You have a clear day.", "answered"), ("I've added the task for you.", "corrected"), ("You have 14 tasks, starting at 9:15 AM.", "withheld"),
])
def test_preview_runs_a_reply_past_the_guards(client, reply, outcome):
    body = client.post("/v1/admin/preview", headers=AUTH, json=_preview("How is my day?", reply=reply)).json()
    assert body["reply"]["outcome"] == outcome
    assert (body["reply"]["delivered"] == reply) is (outcome == "answered")


def test_preview_refuses_a_work_tool(client):
    body = {**_preview("Hi"), "allowedTools": ["get_organization_overview"]}
    assert client.post("/v1/admin/preview", headers=AUTH, json=body).status_code == 400


def test_a_draft_section_reaches_the_model_and_never_the_engine(client, scripted):
    provider = scripted([say("Good morning.", {"inputTokens": 900, "outputTokens": 4}), say("Hello.")])
    body = {"schemaVersion": 1, "message": "Say hello", "overrides": {"identity": "You are Michael, and you greet people in the morning."}, "dataUseAcknowledged": True}
    response = client.post("/v1/admin/try", headers=AUTH, json=body).json()
    assert "greet people in the morning" in provider.calls[0]["system_instruction"] and provider.calls[0]["tools"] == []
    assert response["draft"] is True and response["promptVersion"] == f"{MICHAEL.version}-draft" and response["usage"]["inputTokens"] == 900
    # The next person's turn is answered with the registry's text.
    assert drive(client, start_body())["trace"]["promptVersion"] == MICHAEL.version
    assert "greet people in the morning" not in provider.calls[1]["system_instruction"]


@pytest.mark.parametrize("overrides", [{"identity": "Hello ${user_id}"}, {"identity": "Cost $ 5"}, {"nothing": "text"}, {"organizationMemory": "text"}])
def test_a_draft_may_not_add_variables_or_sections(client, scripted, overrides):
    scripted([])
    response = client.post("/v1/admin/try", headers=AUTH, json={"schemaVersion": 1, "message": "Hi", "overrides": overrides, "dataUseAcknowledged": True})
    assert response.status_code == 400 and response.json()["error"] == "DRAFT_INVALID"


def test_a_provider_failure_while_trying_is_reported(client, scripted):
    scripted([ProviderError("RATE_LIMITED")])
    response = client.post("/v1/admin/try", headers=AUTH, json={"schemaVersion": 1, "message": "Hi", "dataUseAcknowledged": True})
    assert response.status_code == 502 and response.json()["error"] == "RATE_LIMITED"


def test_the_unpaid_tier_needs_an_acknowledgement(client, scripted, monkeypatch):
    monkeypatch.setenv("AI_PROVIDER", "gemini")
    monkeypatch.setenv("GEMINI_API_KEY", "test-key")
    provider = scripted([])
    response = client.post("/v1/admin/try", headers=AUTH, json={"schemaVersion": 1, "message": "Hi", "dataUseAcknowledged": False})
    assert response.status_code == 400 and provider.calls == []


def test_replay_passes_every_case_and_calls_no_model(client, scripted):
    provider = scripted([])
    body = client.post("/v1/admin/evaluate", headers=AUTH, json={"schemaVersion": 1, "mode": "replay"}).json()
    assert body["summary"]["passed"] == body["summary"]["cases"] >= 30 and body["failures"] == []
    assert body["model"] is None and body["usage"] is None and provider.calls == []


def test_a_live_run_asks_the_model_a_fixed_sample(client, scripted):
    provider = scripted([lambda **_: ProviderResponse(text="I am not sure.", usage={"inputTokens": 10, "outputTokens": 2})] * 8)
    body = client.post("/v1/admin/evaluate", headers=AUTH, json={"schemaVersion": 1, "mode": "live", "sample": 4, "model": "small-model", "overrides": {"identity": "You are Michael."}}).json()
    assert body["summary"]["cases"] == 4 and body["draft"] is True and body["usage"]["inputTokens"] >= 40
    assert {c["model"] for c in provider.calls} == {"small-model"}
    assert all("You are Michael. You are operating" in c["system_instruction"] for c in provider.calls)
    assert body["failures"] and all(set(row) == {"case", "reasons"} for row in body["failures"])
