"""Track 1: the published ranking holds every principle in
`shared/intelligence/prioritization-scenarios.json`.

A failure names the principle that broke. The fix is the scoring, never the
scenario: add a scenario for every ranking a person reports as wrong.
"""
from __future__ import annotations

import pytest

from evals.priorities import run, scenarios

SCENARIOS = scenarios()["scenarios"]
RESULTS = {result["id"]: result for result in run()}


@pytest.mark.parametrize("scenario", SCENARIOS, ids=lambda scenario: scenario["id"])
def test_the_ranking_holds_the_principle(scenario):
    result = RESULTS[scenario["id"]]
    assert result["holds"], f"{scenario['principle']} Expected {result['expected']}, got {result['actual']}: {result['scores']}"


def test_every_scenario_states_a_principle_over_tasks_it_contains():
    assert len({scenario["id"] for scenario in SCENARIOS}) == len(SCENARIOS)
    for scenario in SCENARIOS:
        titles = [task["title"] for task in scenario["tasks"]]
        assert scenario["principle"].strip() and len(titles) == len(set(titles))
        assert len(scenario["expectedOrder"]) >= 2 and set(scenario["expectedOrder"]) <= set(titles)
