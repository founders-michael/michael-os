"""Tool-result guidance: declared once in shared/ai/tool-declarations.json, added by the engine.

The Next.js executors return data only; how the model should read a result (a note) and what a
draft asks for next (its next step) are part of Michael's prompt, so they are versioned with it.
"""
from __future__ import annotations

import pytest

from app.orchestration.text import bounded_tool_result, js_json
from app.shared import load_shared_json
from app.tools.catalog import CatalogError, _next_step, _result_note, catalog
from conftest import call, drive, say, start_body

GUIDANCE = load_shared_json("ai/tool-declarations.json")["resultGuidance"]


def test_every_guidance_text_is_used_and_every_use_resolves():
    tools = load_shared_json("ai/tool-declarations.json")["tools"]
    used = {rule["guidance"] for tool in tools for rule in tool.get("resultNotes", [])}
    used |= {text for tool in tools if "nextStep" in tool for text in tool["nextStep"].values()}
    assert used == set(GUIDANCE)
    assert len(catalog()) == len(tools)  # the catalog loads, so every reference resolved and validated


def test_a_note_is_chosen_by_the_result_and_goes_first():
    context = catalog()["get_my_context"]
    empty = context.guide({"preferredName": "Asha", "aboutTheUser": None, "lastUpdated": None})
    written = context.guide({"preferredName": "Asha", "aboutTheUser": "I teach in the mornings.", "lastUpdated": "2026-12-01"})
    assert list(empty) == ["note", "preferredName", "aboutTheUser", "lastUpdated"]
    assert empty["note"] == GUIDANCE["contextEmpty"] and written["note"] == GUIDANCE["contextWritten"]
    proposal = catalog()["prepare_schedule_proposal"]
    assert "note" not in proposal.guide({"status": "OPTIMAL", "sessions": []})
    assert proposal.guide({"status": "not_planned", "code": "PLANNER_TIMEOUT", "reason": "r"})["note"] == GUIDANCE["planNotMade"]


def test_the_note_survives_when_a_long_result_is_cut():
    ranking = {"asOfDate": "2026-12-08", "tasks": [{"title": f"Task {index}", "reasons": ["DUE_IN"] * 20} for index in range(200)]}
    bounded = bounded_tool_result(catalog()["get_task_priorities"].guide(ranking))
    assert bounded["truncated"] is True and bounded["text"].startswith(js_json({"note": GUIDANCE["priorityOrder"]})[:-1])


def test_a_draft_says_what_to_ask_for_next():
    draft = catalog()["draft_task"]
    ready = draft.guide({"saved": False, "kind": "task", "missingRequiredDetails": [], "readyToSave": True})
    missing = draft.guide({"saved": False, "kind": "task", "missingRequiredDetails": ["title", "dueDate"], "readyToSave": False})
    assert list(ready)[-1] == "nextStep" and ready["nextStep"] == GUIDANCE["draftReady"]
    assert missing["nextStep"] == "Ask the user for: title, dueDate. The draft is shown but cannot be saved until these are filled."
    memory = catalog()["draft_organization_memory"].guide({"saved": False, "missingRequiredDetails": ["content"], "readyToSave": False})
    assert memory["nextStep"].startswith("Ask the user for: content. The memory is shown")


def test_a_field_the_result_carries_is_kept_and_other_results_pass_through():
    tasks = catalog()["get_task_priorities"]
    assert tasks.guide({"note": "Executor's own note.", "tasks": []}) == {"note": "Executor's own note.", "tasks": []}
    assert catalog()["get_my_tasks"].guide([{"title": "a"}]) == [{"title": "a"}]
    assert catalog()["get_my_tasks"].guide({"tasks": []}) == {"tasks": []}


@pytest.mark.parametrize(("rule", "guidance"), [
    ({"guidance": "nope"}, {"x": "Text."}),
    ({"guidance": "x"}, {"x": "Ask for ${missing}."}),
    ({"guidance": "x", "when": {"a": {"nested": True}}}, {"x": "Text."}),
    ({"guidance": "x", "when": ["a"]}, {"x": "Text."}),
])
def test_a_malformed_result_note_is_refused(rule, guidance):
    with pytest.raises(CatalogError):
        _result_note("get_my_tasks", rule, guidance)


def test_a_next_step_is_for_drafts_and_names_only_the_missing_details():
    guidance = {"ready": "Press Save.", "missing": "Ask for ${missing}.", "odd": "Ask for ${title}."}
    assert _next_step("draft_task", {"ready": "ready", "missing": "missing"}, guidance) == ("Press Save.", "Ask for ${missing}.")
    for tool, step in [("get_my_tasks", {"ready": "ready", "missing": "missing"}), ("draft_task", {"ready": "ready", "missing": "odd"}), ("draft_task", {"ready": "missing", "missing": "missing"})]:
        with pytest.raises(CatalogError):
            _next_step(tool, step, guidance)


def test_the_model_reads_the_guidance_with_the_result(client, scripted):
    provider = scripted([call(("draft_task", {"title": "Call the bank"})), say("Here is the draft; press Save to keep it.")])
    result = {"saved": False, "kind": "task", "draftPresentedToUser": True, "missingRequiredDetails": ["dueDate"], "readyToSave": False}
    payload = {"kind": "draft", "draftKind": "task", "draft": {"kind": "task", "values": {"title": "Call the bank"}}}
    drive(client, start_body("Add a task to call the bank"), lambda c: {"status": "completed", "modelResult": result, "clientPayload": payload})
    [sent] = provider.calls[1]["results"]
    assert sent.result["nextStep"] == "Ask the user for: dueDate. The draft is shown but cannot be saved until these are filled."
