"""E6: session times come only from the deterministic planner, and Michael states no clock time it was not given."""
from __future__ import annotations

from datetime import date, timedelta
from typing import Any

import pytest

from app.guards.time_containment import check_time_containment
from app.orchestration.instruction import MONTH_NOTE, PLAN_FAILED_NOTE, TIME_RETRY_NOTE, UNGROUNDED_REPLY, local_today
from app.orchestration.intents import asks_to_plan_month, plan_dates
from conftest import LIFESTYLE_TOOLS, call, drive, say, start_body

TUESDAY = date(2026, 12, 8)


# --- the time guard -------------------------------------------------------------------------------

def test_a_time_a_source_gave_may_be_repeated_in_any_spelling():
    sources = [{"sessions": [{"task": "Write the grant application", "when": "Tue, Dec 8, 2:00 PM – 4:00 PM"}]}]
    for reply in ["Write the grant application from 2:00 PM to 4:00 PM.", "Grant work 14:00–16:00.", "Starts at 2 pm, ends 4pm."]:
        assert check_time_containment(reply, sources).contained, reply


def test_a_time_no_source_gave_is_caught():
    sources = [{"sessions": [{"when": "Tue, Dec 8, 2:00 PM – 4:00 PM"}]}, "Plan my day"]
    result = check_time_containment("Start the grant at 9:00 AM, then the workshop at 2:00 PM.", sources)
    assert not result.contained and result.invented == ["9:00 AM"]


def test_utc_instants_are_not_sources_and_numbers_are_not_times():
    # 08:30 UTC is 2:00 PM in Kolkata: a model reading the instant off would state the wrong time.
    assert not check_time_containment("Your session starts at 8:30.", [{"startAt": "2026-12-08T08:30:00.000Z"}]).contained
    assert check_time_containment("You have 3 tasks, 2 overdue, due 2026-12-10, at 60% done.", []).contained


def test_the_user_may_be_quoted():
    assert check_time_containment("You said you finish work at 6:30 PM.", ["I finish work at 6:30 PM", "2026-12-08"]).contained


@pytest.mark.parametrize(("source", "reply"), [
    ("Remind me about the dentist at 9 tomorrow", "Your dentist reminder would be at 9:00 AM."),
    ("I usually go to bed around 11", "You go to bed around 11:00 PM."),
    ("Keep my mornings free from 9 to 11", "Your mornings stay free from 9:00 to 11:00."),
    ("Block between 2 and 4 for calls", "Calls from 2:00 PM to 4:00 PM."),
    ("Lunch is at 1 o'clock", "Lunch at 1:00 PM."),
    ({"tasks": [{"title": "Gym at 7"}]}, "Your gym task says 7:00."),
])
def test_a_bare_hour_given_as_a_time_is_a_source(source, reply):
    # "at 9" is how people say a time; repeating it with minutes is not inventing one.
    assert check_time_containment(reply, [source]).contained, reply


def test_a_bare_number_is_not_a_stated_hour():
    for source in ["I have 3 tasks left", "Steps went up by 5% this week", "Round it to 9.5 hours"]:
        assert not check_time_containment("Start at 9:00 AM.", [source]).contained, source
    # And a stated hour allows that hour only.
    assert check_time_containment("Start at 10:00 AM.", ["Remind me at 9"]).invented == ["10:00 AM"]


def test_a_duration_written_like_a_time_is_not_a_clock_time():
    for reply in ["Budget 1:30 hours for the essay.", "Each session is 0:45 min.", "That takes 2:00 h in total."]:
        assert check_time_containment(reply, []).contained, reply
    # A real time beside it is still checked.
    assert check_time_containment("Budget 1:30 hours, starting at 4:00 PM.", []).invented == ["4:00 PM"]


# --- which requests plan the user's time, and for which dates --------------------------------------

@pytest.mark.parametrize(("message", "dates"), [
    ("Plan my week.", ("2026-12-08", "2026-12-14")),
    ("Can you plan out the rest of my week?", ("2026-12-08", "2026-12-14")),
    ("Schedule my tasks for tomorrow.", ("2026-12-09", "2026-12-09")),
    ("Plan next week", ("2026-12-14", "2026-12-20")),
    ("Help me plan my weekend", ("2026-12-12", "2026-12-13")),
    ("Organize my Thursday", ("2026-12-10", "2026-12-10")),
    ("Plan my day", ("2026-12-08", "2026-12-08")),
    ("Time-block my afternoon", ("2026-12-08", "2026-12-08")),
    ("Schedule my tasks", ("2026-12-08", "2026-12-14")),
    ("Build my routine for tomorrow.", ("2026-12-09", "2026-12-09")),
    # Feature E: a day that slipped is replanned from now, by the same planner.
    ("Replan the rest of my day", ("2026-12-08", "2026-12-08")),
    ("Can you re-plan my afternoon?", ("2026-12-08", "2026-12-08")),
    ("Reschedule my tasks for tomorrow", ("2026-12-09", "2026-12-09")),
    # Feasibility is the solver's answer: "before Friday" ends Thursday, "by Thursday" includes it.
    ("Can I finish the tax return before Friday?", ("2026-12-08", "2026-12-10")),
    ("Can I get the deck done by Thursday?", ("2026-12-08", "2026-12-10")),
    ("Could I fit in the report this week?", ("2026-12-08", "2026-12-14")),
    ("Plan my week before the end of the month", ("2026-12-08", "2026-12-14")),
])
def test_a_planning_request_names_its_dates_within_the_planners_week(message, dates):
    found = plan_dates(message, TUESDAY)
    assert found is not None and (found[0].isoformat(), found[1].isoformat()) == dates
    assert (found[1] - found[0]).days <= 6 and found[0] >= TUESDAY


@pytest.mark.parametrize("message", [
    "Schedule a call with the bank for tomorrow", "Plan a trip to Goa", "Plan my month", "What should I do today?",
    "What's on my calendar this week?", "Add a task to plan the offsite", "Build me a morning routine.",
    "Reschedule my dentist appointment", "Replan the launch",
])
def test_other_requests_do_not_run_the_planner(message):
    assert plan_dates(message, TUESDAY) is None


@pytest.mark.parametrize(("message", "month"), [
    ("Make me a plan for all of December.", True), ("Plan my month", True), ("Help me plan out next month", True),
    ("Plan my week before the end of the month", False), ("Schedule my tasks for December 12", False), ("Plan my day", False),
])
def test_a_month_is_recognised_only_when_no_shorter_span_is_named(message, month):
    assert asks_to_plan_month(message) is month


def test_a_sunday_weekend_is_today_and_a_saturday_one_includes_today():
    assert plan_dates("Plan my weekend", date(2026, 12, 13)) == (date(2026, 12, 13), date(2026, 12, 13))
    assert plan_dates("Plan my weekend", date(2026, 12, 12)) == (date(2026, 12, 12), date(2026, 12, 13))


# --- the planner runs first for a planning request ---------------------------------------------------

PROPOSAL = {
    "status": "OPTIMAL", "timeZone": "Asia/Kolkata", "dates": {"from": "2026-12-08", "to": "2026-12-14"},
    "summary": {"tasksRequested": 2, "tasksScheduled": 1, "tasksUnscheduled": 1},
    "sessions": [{"task": "Write the grant application", "date": "2026-12-08", "when": "Tue, Dec 8, 2:00 PM – 4:00 PM", "durationMinutes": 120}],
    "unscheduled": [{"task": "Deep clean the kitchen", "reason": "No free time remains inside configured availability."}],
    "explanations": [{"task": "Write the grant application", "explanation": "Ranked 1 of 2 in Michael's priority order. It finishes before its due date."}],
    "warnings": [],
}
CONTEXT = {"schemaVersion": 1, "asOf": {"date": "2026-12-08", "weekday": "TUESDAY", "time": "9:00 AM", "timeZone": "Asia/Kolkata"}, "sections": []}
TOOLS = [*LIFESTYLE_TOOLS, "get_my_memories"]


def server(calls: list[dict[str, Any]], proposal: dict[str, Any] | None = None):
    def run(c):
        calls.append(c)
        if c["name"] == "prepare_schedule_proposal":
            result = proposal or PROPOSAL
            outcome = {"status": "completed", "modelResult": result}
            if result.get("status") != "not_planned":
                outcome["clientPayload"] = {"kind": "planningProposal"}
            return outcome
        if c["name"] == "get_my_context":
            return {"status": "completed", "modelResult": CONTEXT}
        return {"status": "completed", "modelResult": {"memories": []}}
    return run


def test_a_planning_request_runs_the_planner_before_the_model(client, scripted):
    provider = scripted([say("The planner proposes Write the grant application on Tue, Dec 8, 2:00 PM – 4:00 PM. Deep clean the kitchen did not fit. Approve it below.")])
    calls: list[dict[str, Any]] = []
    final, steps = drive(client, start_body("Plan my week", allowedTools=TOOLS), server(calls))
    plan = next(step for step in steps if step["action"] == "execute" and step["call"]["name"] == "prepare_schedule_proposal")
    # A prefetch is attempt 0: its proposal is delivered with whichever attempt's reply is accepted.
    today = date.fromisoformat(local_today("Asia/Kolkata"))
    assert plan["attempt"] == 0
    assert plan["call"]["arguments"] == {"fromDate": today.isoformat(), "toDate": (today + timedelta(days=6)).isoformat()}
    sent = provider.calls[0]["messages"][-1]["content"]
    assert "the planner was run for this message" in sent and "Tue, Dec 8, 2:00 PM – 4:00 PM" in sent and "Never add, move or invent a session" in sent
    assert final["trace"]["reply"] == "answered" and final["payloadAttempt"] == 1
    assert {"name": "prepare_schedule_proposal", "status": "completed"} in final["toolActivity"]


def test_the_dates_come_from_the_request_on_the_users_own_day(client, scripted):
    scripted([say("Here is tomorrow.")])
    calls: list[dict[str, Any]] = []
    drive(client, start_body("Schedule my tasks for tomorrow", allowedTools=TOOLS, timeZone="Pacific/Kiritimati"), server(calls))
    plan = next(c for c in calls if c["name"] == "prepare_schedule_proposal")
    tomorrow = (date.fromisoformat(local_today("Pacific/Kiritimati")) + timedelta(days=1)).isoformat()
    assert plan["arguments"] == {"fromDate": tomorrow, "toDate": tomorrow}


def test_the_prefetched_proposal_is_the_replys_only_one(client, scripted):
    provider = scripted([call(("prepare_schedule_proposal", {"fromDate": "2026-12-09", "toDate": "2026-12-09"})), say("Here is the plan the planner made.")])
    calls: list[dict[str, Any]] = []
    drive(client, start_body("Plan my week", allowedTools=TOOLS), server(calls))
    assert [c["name"] for c in calls].count("prepare_schedule_proposal") == 1
    [refused] = provider.calls[1]["results"]
    assert refused.is_error and "Only one schedule proposal" in refused.result["error"]


def test_a_plan_the_planner_could_not_make_is_explained(client, scripted):
    provider = scripted([say("The planner could not make a plan: there are no open tasks to plan.")])
    not_planned = {"status": "not_planned", "code": "NO_TASKS", "reason": "There are no open tasks to plan."}
    final, _ = drive(client, start_body("Plan my day", allowedTools=TOOLS), server([], not_planned))
    sent = provider.calls[0]["messages"][-1]["content"]
    assert "No schedule was made" in sent and "do not suggest times of your own" in sent
    assert final["trace"]["reply"] == "answered"


def test_an_invented_session_time_is_retried_then_withheld(client, scripted):
    invented = "I'd do the grant at 9:00 AM tomorrow and the kitchen at 11:30 AM."
    provider = scripted([say(invented), say(invented)])
    final, _ = drive(client, start_body("Plan my week", allowedTools=TOOLS), server([]))
    # A made-up time cannot be fixed by another lookup: the retry asks for honesty instead.
    assert provider.calls[1]["messages"][-1]["content"].endswith(TIME_RETRY_NOTE)
    assert final["message"] == UNGROUNDED_REPLY and final["payloadAttempt"] is None and final["trace"]["reply"] == "withheld"


def test_an_honest_retry_is_accepted(client, scripted):
    provider = scripted([say("Call New York at 5:30 AM their time."), say("I can't convert times myself: your call is at 4 PM your time.")])
    final, _ = drive(client, start_body("My call is at 4 PM my time. What time is that in New York?", allowedTools=TOOLS), server([]))
    assert provider.calls[1]["messages"][-1]["content"].endswith(TIME_RETRY_NOTE)
    assert final["message"].startswith("I can't convert times myself") and final["trace"]["attempts"] == 2


def test_a_month_request_is_offered_a_week_and_the_planner_does_not_run(client, scripted):
    provider = scripted([say("The planner plans up to 7 days at a time. Shall I plan this week?")])
    calls: list[dict[str, Any]] = []
    drive(client, start_body("Make me a plan for all of December.", allowedTools=TOOLS), server(calls))
    assert "prepare_schedule_proposal" not in [c["name"] for c in calls]
    assert MONTH_NOTE in provider.calls[0]["messages"][-1]["content"]


def test_a_planner_that_cannot_be_reached_is_explained(client, scripted):
    provider = scripted([say("I couldn't make a plan right now; please try again shortly.")])

    def unreachable(c):
        return {"status": "failed"} if c["name"] == "prepare_schedule_proposal" else server([])(c)

    final, _ = drive(client, start_body("Plan my afternoon.", allowedTools=TOOLS), unreachable)
    assert PLAN_FAILED_NOTE in provider.calls[0]["messages"][-1]["content"]
    assert all(item["name"] != "prepare_schedule_proposal" for item in final["toolActivity"])


def test_without_a_planning_request_the_planner_waits_for_the_model(client, scripted):
    scripted([say("You have two tasks today.")])
    calls: list[dict[str, Any]] = []
    drive(client, start_body("What's on today?", allowedTools=TOOLS), server(calls))
    assert "prepare_schedule_proposal" not in [c["name"] for c in calls]
