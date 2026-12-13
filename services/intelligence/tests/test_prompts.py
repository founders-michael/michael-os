"""The prompt registry: one way to compose a prompt, strict placeholders, a digest that follows the texts."""
from __future__ import annotations

import dataclasses

import pytest

from app.orchestration import instruction as inst
from app.prompts.capture import CAPTURE
from app.prompts.classify import CLASSIFY
from app.prompts.michael import MICHAEL
from app.prompts.registry import PromptSet, Section, trace_fields


def test_every_placeholder_is_one_the_engine_fills():
    assert MICHAEL.placeholders() == {"today", "zone", "name", "priority_tool", "owner", "memories", "tool", "result", "context", "from_date", "to_date"}
    assert CLASSIFY.placeholders() == {"key", "name", "description", "title", "categories", "record"}
    assert CAPTURE.placeholders() == {"today", "weekday", "goals", "projects", "text"}


def test_each_product_gets_one_boundary_and_only_its_own_sections():
    personal = inst.system_instruction("lifestyle", "2026-12-08", "Asia/Kolkata")
    work = inst.system_instruction("work", "2026-12-08")
    assert personal.count("You are operating only in") == 1 and work.count("You are operating only in") == 1
    assert "LifestyleOS. Use only the provided personal tools" in personal and "WorkOS for the single organization" in work
    assert "get_task_priorities" in personal and "get_work_task_priorities" not in personal
    assert "get_work_task_priorities" in work and "draft_memory with it" not in work


def test_a_section_that_needs_a_value_is_left_out_without_it():
    assert "asked to be called" not in inst.system_instruction("lifestyle", "2026-12-08", None, None)
    named = inst.system_instruction("lifestyle", "2026-12-08", None, 'Asha ${today}')
    # The name is data: quoted, and never read as a placeholder.
    assert 'The user asked to be called "Asha ${today}".' in named


def test_a_missing_value_fails_instead_of_leaving_a_gap():
    with pytest.raises(KeyError):
        MICHAEL.compose("lifestyle", {"today": "2026-12-08"})
    with pytest.raises(KeyError):
        MICHAEL.text("priorityNote", tool="get_task_priorities")
    with pytest.raises(ValueError):
        MICHAEL.compose("industry", {})


def test_json_braces_in_a_text_are_literal():
    assert '{"categoryKey": "<key from the list or null>"' in CLASSIFY.text("instruction")


def test_the_digest_follows_every_text():
    reworded = dataclasses.replace(MICHAEL, texts={**MICHAEL.texts, "lookupLimit": "Ask a narrower question."})
    moved = dataclasses.replace(MICHAEL, sections=tuple(reversed(MICHAEL.sections)))
    scoped = dataclasses.replace(MICHAEL, sections=(Section("x", "Text.", ("work",)),))
    unscoped = dataclasses.replace(MICHAEL, sections=(Section("x", "Text."),))
    digests = {MICHAEL.digest(), reworded.digest(), moved.digest(), scoped.digest(), unscoped.digest()}
    assert len(digests) == 5
    assert MICHAEL.digest() == dataclasses.replace(MICHAEL).digest()


def test_the_tool_declarations_are_part_of_michaels_prompt(monkeypatch):
    from app.prompts import registry

    original = registry.load_shared_json
    monkeypatch.setattr(registry, "load_shared_json", lambda path: {**original(path), "extra": True})
    changed = MICHAEL.digest()
    monkeypatch.setattr(registry, "load_shared_json", original)
    assert changed != MICHAEL.digest()


def test_a_reply_names_its_prompt():
    assert trace_fields(MICHAEL) == {"promptVersion": MICHAEL.version, "promptDigest": MICHAEL.digest()[:12]}
    assert trace_fields(PromptSet(name="x", version="x-v1"))["promptVersion"] == "x-v1"
