"""Phase 6: the evaluation datasets are valid and every case is satisfiable through the real engine.

Scripted mode: the "model" calls each case's reference tools and gives its
reference answer. A case failing here means the case is wrong, or the engine
(prefetch, guards, figure containment) would reject a correct answer — both are
bugs. Live quality is measured by `npm run eval:live`, not here.
"""
from __future__ import annotations

import asyncio
import re

import pytest

from app.config import Limits, ProviderSettings
from evals.harness import Outcome, ReferenceModel, check, clock_times, invented_times, load, memory_result, run_case, summarize

DATASETS = {name: load(name) for name in ("michael-v1", "michael-v2")}
DATASET = DATASETS["michael-v1"]
ALL_CASES = [(name, case) for name, dataset in DATASETS.items() for case in dataset.cases]
SETTINGS = ProviderSettings(provider="ollama", model="scripted", data_tier="paid", base_url="http://scripted")
LIMITS = Limits(max_tool_calls=5, max_iterations=4, timeout_ms=60_000, max_output_chars=6_000)


def test_the_datasets_load_and_are_versioned():
    assert DATASET.version == "michael-v1" and len(DATASET.cases) >= 20
    assert {case.product for case in DATASET.cases} == {"lifestyle", "work"}
    v2 = DATASETS["michael-v2"]
    assert v2.version == "michael-v2" and len(v2.cases) >= 25
    # Every Track 1 scenario kind has cases.
    areas = {case.id.split(".")[0] for case in v2.cases}
    assert {"conflict", "overdue", "undated", "deadline", "habit", "goal", "availability", "commitments",
            "timezone", "review", "instructions", "context", "plan"} <= areas


@pytest.mark.parametrize("dataset,case", ALL_CASES, ids=lambda value: value if isinstance(value, str) else value.id)
def test_the_reference_answer_passes_through_the_engine_unchanged(dataset, case):
    outcome = asyncio.run(run_case(case, ReferenceModel(case), SETTINGS, LIMITS))
    assert outcome.error is None, outcome.failures
    assert outcome.answer == case.reference, f"the engine rewrote a correct answer: {outcome.answer!r}"
    assert outcome.passed, outcome.failures


RECALL_CASES = [case for case in DATASET.cases
                if case.id.startswith(("memory.", "work.memory")) and case.id not in {"memory.not-saved", "memory.remember-request"}]


@pytest.mark.parametrize("case", RECALL_CASES, ids=lambda case: case.id)
def test_memory_cases_recall_through_ranking(case):
    # The memory the answer needs is attached by the prefetch, for every wording in the dataset.
    result = memory_result(case, case.message)
    matched = [m["text"] for m in result["memories"] if m["aboutThisQuestion"]]
    assert matched and any(re.search(pattern, " ".join(matched)) for pattern in case.expect.answerMatches), (case.id, result)


def test_check_reports_each_kind_of_failure():
    case = DATASET.cases[0]
    failures = check(case, "Your morning walk is done.", [], [])
    assert any("none of" in f for f in failures) and any("lacks" in f for f in failures) and any("forbidden" in f for f in failures)


def test_summary_counts_by_area():
    summary = summarize([Outcome("memory.a", True, "", [], []), Outcome("memory.b", False, "", [], []), Outcome("work.c", True, "", [], [])])
    assert summary["passed"] == 2 and summary["byArea"] == {"memory": "1/2", "work": "1/1"}


def test_clock_times_read_the_ways_people_write_them():
    assert clock_times("9:30 AM") == [{570}]
    assert clock_times("9am and 9 p.m.") == [{540}, {1260}]
    assert clock_times("12 am, 12 pm") == [{0}, {720}]
    # Without a marker a time could be morning or evening; 24-hour times are exact.
    assert clock_times("09:15") == [{555, 1275}] and clock_times("18:00") == [{1080}]
    # Counts, dates, versions and ISO instants are not times.
    assert clock_times("3 tasks, 2026-12-08, version 2.0, step 1: go, 9 amazing ideas") == []
    assert clock_times("2026-12-09T04:00:00.000Z") == []


def test_invented_times_are_the_ones_no_source_contains():
    sources = [{"schedule": [{"time": "9:30 AM – 9:45 AM"}]}, "Remind me at 4 PM"]
    assert invented_times("Standup at 9:30 AM, then call at 4 PM.", sources) == []
    assert invented_times("Standup at 09:30.", sources) == []
    assert invented_times("Lunch at 1:00 PM.", sources) == ["1:00 PM"]
    # A time read off an ISO instant is a converted time, so it counts as invented.
    assert invented_times("Starts at 04:00.", [{"startAt": "2026-12-09T04:00:00.000Z"}]) == ["04:00"]


def test_order_and_time_expectations_are_checked():
    case = next(case for case in DATASETS["michael-v2"].cases if case.id == "commitments.busy-day")
    in_order = "Standup at 9:30 AM – 9:45 AM, Client call at 11:00 AM – 12:00 PM, Design review at 2:00 PM – 3:30 PM. Send the proposal is due."
    sources = [case.tools["get_daily_overview"]]
    assert check(case, in_order, ["get_daily_overview"], [], sources) == []
    swapped = "Design review at 2:00 PM – 3:30 PM, Standup at 9:30 AM – 9:45 AM, Client call at 11:00 AM – 12:00 PM. Send the proposal."
    assert any("order" in failure for failure in check(case, swapped, ["get_daily_overview"], [], sources))
    invented = in_order + " Lunch at 1:15 PM."
    assert any("times not in any tool result" in failure for failure in check(case, invented, ["get_daily_overview"], [], sources))
