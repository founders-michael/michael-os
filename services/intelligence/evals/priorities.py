"""Michael's ranking against its published principles (shared/intelligence/prioritization-scenarios.json).

Deterministic: no model, no data. `tests/test_priority_scenarios.py` requires
every scenario to hold for the published model. Run it directly to record how a
model scores the scenarios before a scoring change:

    cd services/intelligence && .venv/bin/python -m evals.priorities --baseline pre-v2
"""
from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path
from typing import Any

from app.shared import load_shared_json
from app.tasks.prioritization import model, prioritize
from app.tasks.signal import TaskSignal

BASELINES = Path(__file__).parent / "baselines"


def scenarios() -> dict[str, Any]:
    return load_shared_json("intelligence/prioritization-scenarios.json")


def task_signal(index: int, task: dict[str, Any], as_of: str) -> TaskSignal:
    product = task.get("product", "lifestyle")
    work = product == "work"
    fields: dict[str, Any] = {
        "ref": f"t{index + 1}", "product": product, "title": task["title"], "status": task.get("status", "todo"),
        "priority": task.get("priority", "medium"), "dueDate": task.get("dueDate"), "createdDate": task.get("createdDate", as_of),
        "estimateMinutes": task.get("estimateMinutes"), "remainingMinutes": task.get("remainingMinutes"),
        "actualEffort": {"available": False},
        "dependencies": task.get("dependencies", {"openBlockers": 0, "openDependents": 0} if work else None),
        "assignment": task.get("assignment", {"assigneeCount": 1, "assignedToViewer": True} if work else None),
        "alignment": task.get("alignment", {"goals": [], "project": None}),
        "postponements": task.get("postponements", None if work else 0),
    }
    return TaskSignal(**fields)


def run() -> list[dict[str, Any]]:
    data = scenarios()
    as_of = data["asOfDate"]
    results = []
    for scenario in data["scenarios"]:
        signals = [task_signal(i, task, as_of) for i, task in enumerate(scenario["tasks"])]
        titles = {signal.ref: signal.title for signal in signals}
        ranked = prioritize(signals, as_of)["ranked"]
        order = [titles[item["ref"]] for item in ranked]
        expected = scenario["expectedOrder"]
        actual = [title for title in order if title in expected]
        results.append({
            "id": scenario["id"], "holds": actual == expected, "expected": expected, "actual": actual,
            "scores": {titles[item["ref"]]: item["score"] for item in ranked},
        })
    return results


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--baseline", default="", help="also write a committed record with this label")
    args = parser.parse_args()
    results = run()
    version = model().version
    for result in results:
        print(f"{'HOLDS' if result['holds'] else 'BROKEN'} {result['id']}  {result['actual']}  {result['scores']}")
    held = sum(result["holds"] for result in results)
    print(f"\n{version}: {held}/{len(results)} principles hold")
    if args.baseline:
        if not all(ch.isalnum() or ch in "-_" for ch in args.baseline):
            parser.error("--baseline takes letters, digits, '-' and '_' only")
        BASELINES.mkdir(exist_ok=True)
        record = BASELINES / f"prioritization-scenarios-{version}-{args.baseline}.json"
        record.write_text(json.dumps({"model": version, "label": args.baseline, "recordedAt": time.strftime("%Y-%m-%d"),
                                      "held": held, "scenarios": len(results), "results": results}, indent=2) + "\n", encoding="utf-8")
        print(f"Baseline: {record}")
    return 0 if held == len(results) else 1


if __name__ == "__main__":
    sys.exit(main())
