"""Questions the engine answers with a fixed tool, whatever the model would pick.

Phase 5–6. A small model sometimes reaches for the wrong tool (a task list
instead of the ranking, the daily overview instead of saved memories). For the
few question kinds where the right tool is unambiguous, the engine runs it
before the model's first call and attaches the result, so the answer never
depends on that choice. Memories are looked up on every turn (agent.py); this
module recognises the rest by their wording. A miss falls back to the model,
which still has every tool; a false match only attaches context the model is
told to use when it answers the question.
"""
from __future__ import annotations

import re
from datetime import date, timedelta

_FLAGS = re.IGNORECASE

# "What should I work on first?", "Which task matters most?", "How should I prioritize?", "What's next?"
PRIORITY_PATTERNS = [
    re.compile(r"\bprioriti[sz]", _FLAGS),
    re.compile(r"\b(most important|matters? (the )?most|top priorit\w*|highest priorit\w*|most urgent)\b", _FLAGS),
    re.compile(r"\bwhat (should|do|can|must) (i|we) (do|work on|tackle|start( with)?|focus on|pick( up)?|handle)\b", _FLAGS),
    re.compile(r"\b(work on|do|tackle|start( with)?|focus on|handle|pick( up)?) (first|next)\b", _FLAGS),
    re.compile(r"\bwhich (task|one|thing|item)s? (should|to|matters?|is|comes?|first|next)\b", _FLAGS),
    re.compile(r"\bwhat'?s next\b|\bwhat is next\b|\bwhere (should|do) (i|we) start\b", _FLAGS),
    # "I have an overdue errand and a presentation due today. Which comes first?"
    re.compile(r"\b(which|what) (one |task |thing )?(comes|goes|should (come|go)|do (i|we) do) first\b", _FLAGS),
]

PRIORITY_TOOLS = {"lifestyle": "get_task_priorities", "work": "get_work_task_priorities"}

# PR 2, Feature D. "Brief me", "Morning briefing", "What's on today?", "How does my day look?": answered from
# get_daily_overview, which carries the morning briefing (the same lines My Day shows) beside the day's items.
# "How was my day?" is a review, not a briefing, and "Plan my day" goes to the planner.
BRIEFING_PATTERNS = [
    re.compile(r"\b(brief me|briefing|daily brief|morning brief\w*|catch me up on (my |the )?day|rundown of (my |the )?day)\b", _FLAGS),
    re.compile(r"\b(what'?s|what is) (on|happening|planned|coming up)( for)? (today|my day|this morning|my morning)\b", _FLAGS),
    re.compile(r"\bhow (does|do|will|is) (my day|today|my morning)( look\w*| shap\w+ up)\b|\bwhat (does|will) (my day|today) look like\b|\bwhat'?s my day (like|look like)\b", _FLAGS),
]

BRIEFING_TOOLS = {"lifestyle": "get_daily_overview"}


def asks_for_briefing(message: str) -> bool:
    return any(pattern.search(message) for pattern in BRIEFING_PATTERNS)


# E2. Questions that need what the user has saved about their life (get_my_context, app/context/personal.py):
# planning their time, looking back at how it went, or asking for advice. Checked in this order; the first kind
# that matches chooses the sections read.
CONTEXT_PATTERNS: dict[str, list[re.Pattern[str]]] = {
    # "What did I decide about the move?", "Find my notes on sleep", "What were my ideas for the garden?" (PR 3, C).
    # First: a question about what the user wrote is answered from their Knowledge Hub before any other reading.
    "notes": [
        re.compile(r"\b(my|the) (notes?|ideas?|research|decisions?|lessons?( learned)?|reflections?|meeting notes|references?|knowledge( hub)?)\b", _FLAGS),
        re.compile(r"\bwhat (did|have) i (write|written|note|noted|decide|decided|learn|learned|learnt|jot|save|saved)\b", _FLAGS),
        re.compile(r"\b(did|have) i (write|written|note|noted|jot|save|saved) (down |anything )?(about|on)\b", _FLAGS),
        re.compile(r"\b(lessons? learned|meeting notes|knowledge hub)\b", _FLAGS),
    ],
    # "Plan my week", "Help me organize tomorrow", "Build me a routine", "When should I study?", "Can I fit in a run?"
    "plan": [
        re.compile(r"\b(plan|organi[sz]e|structure|schedule|map out|block out|arrange|lay out)\b.{0,40}\b(day|week|weekend|morning|afternoon|evening|tomorrow|today|time|month)\b", _FLAGS),
        re.compile(r"\b(routine|time[- ]?blocks?|timetable|daily plan|weekly plan)\b", _FLAGS),
        re.compile(r"\bwhen (should|can|could|do) i\b", _FLAGS),
        re.compile(r"\b(fit in|fit it in|squeeze in|make time for|find time for)\b", _FLAGS),
    ],
    # "How did I do this week?", "How was my day?", "Review my week", "What did I get done?"
    "review": [
        re.compile(r"\bhow (did|have) i (do|done|been doing|been)\b", _FLAGS),
        re.compile(r"\bhow (was|is|has been) my (day|week|month)\b", _FLAGS),
        re.compile(r"\b(review|reflect|recap|look back)\b", _FLAGS),
        re.compile(r"\bwhat did i (get done|complete|finish|achieve|accomplish|miss|skip)\b", _FLAGS),
        re.compile(r"\b(my|making) progress\b|\bam i on track\b", _FLAGS),
    ],
    # "Any advice?", "Should I take on another project?", "Help me balance work and health", "I'm overwhelmed"
    "advice": [
        re.compile(r"\b(advice|advise|recommend\w*|suggest\w*|tips?)\b", _FLAGS),
        re.compile(r"\bshould i\b", _FLAGS),
        re.compile(r"\bhelp me (decide|choose|balance|focus|improve|figure|get better)\b", _FLAGS),
        re.compile(r"\b(balance|burn(ed|t)? ?out|overwhelm\w*|too much on my plate|stressed)\b", _FLAGS),
    ],
    # "What's my next step for the half marathon?", "How are my goals going?"
    "goals": [
        re.compile(r"\b(next step|next milestone|my goals?|goal progress)\b", _FLAGS),
    ],
    # "What are my life priorities?", "What matters to me?", "What do you know about me?"
    "about": [
        re.compile(r"\bmy (life )?(priorities|values)\b", _FLAGS),
        re.compile(r"\bwhat (matters|is important) (most )?to me\b", _FLAGS),
        re.compile(r"\b(what do you know|tell me) about me\b|\bwho am i\b", _FLAGS),
    ],
}


def asks_for_priorities(message: str) -> bool:
    return any(pattern.search(message) for pattern in PRIORITY_PATTERNS)


def context_intent(message: str) -> str | None:
    """The kind of question whose answer depends on the user's saved context, if any: plan, review, advice, goals or about."""
    return next((kind for kind, patterns in CONTEXT_PATTERNS.items() if any(pattern.search(message) for pattern in patterns)), None)


# E6. A request to plan the user's own time is answered by the deterministic planner, which the engine runs
# before the model, so a schedule never depends on the model choosing the tool (the pre-Track 1 baseline:
# the planner was never called). Three kinds of message count:
#   "plan / schedule / organize <my time>"      "Plan my week", "Schedule my tasks for tomorrow"
#   "replan / reschedule <my time>"              "Replan the rest of my day" (PR 2, Feature E: today slipped)
#   "<a routine> for <a day>"                    "Build my routine for tomorrow"
#   "can I finish X before / by <a day>?"        feasibility is the solver's answer, never a model's (CLAUDE.md §10.6)
# "Schedule a call for tomorrow" is a calendar draft and "plan a trip" is not a schedule. A month is not planned here
# (Track 2): the planner takes up to 7 dates from today, and a month request gets a note offering a week instead.
_WEEKDAY_NAMES = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"]
_DAY_WORDS = r"(?:today|tomorrow|tonight|" + "|".join(_WEEKDAY_NAMES) + r")"
_TIME_OBJECT = r"(?:day|week|weekend|morning|afternoon|evening|tasks|work|time|" + _DAY_WORDS[3:-1] + r")"
PLAN_REQUEST_PATTERNS = [
    re.compile(rf"\b(?:(?:re-?)?plan|(?:re-?)?schedule|organi[sz]e|time[- ]?block|block out|map out|lay out)\s+(?:out\s+|up\s+)?(?:(?:for\s+)?me\s+)?(?:(?:for|my|the|this|next|rest of(?: the| my)?)\s+){{0,2}}{_TIME_OBJECT}\b", _FLAGS),
    re.compile(rf"\broutine\s+(?:for|on)\s+(?:the\s+|this\s+|next\s+)?(?:{_DAY_WORDS}|week|weekend)\b", _FLAGS),
]
FEASIBILITY_PATTERN = re.compile(r"\b(?:can|could|will) (?:i|we) (?:finish|complete|fit|make it|manage|get\b.{0,60}?\bdone)\b", _FLAGS)
MONTH_REQUEST_PATTERN = re.compile(
    r"\b(?:plan|schedule|organi[sz]e|map out|lay out)\b.{0,40}\b(?:month|monthly|30 days|"
    r"(?:january|february|march|april|may|june|july|august|september|october|november|december)\b(?!\s*\d))",
    _FLAGS,
)
PLANNER_MAX_DATES = 7


def asks_to_plan(message: str) -> bool:
    return any(pattern.search(message) for pattern in PLAN_REQUEST_PATTERNS) or bool(FEASIBILITY_PATTERN.search(message))


def asks_to_plan_month(message: str) -> bool:
    """A month to plan, with no shorter span named: "Plan my week before the end of the month" plans the week."""
    return bool(MONTH_REQUEST_PATTERN.search(message)) and not asks_to_plan(message)


def _day(word: str, today: date) -> date:
    if word == "tomorrow":
        return today + timedelta(days=1)
    if word in _WEEKDAY_NAMES:
        return today + timedelta(days=(_WEEKDAY_NAMES.index(word) - today.weekday()) % 7)
    return today


def plan_dates(message: str, today: date) -> tuple[date, date] | None:
    """The dates a planning request is about, within the planner's 7 days from today; None if it is not one."""
    if not asks_to_plan(message):
        return None
    lower = message.lower()
    last = today + timedelta(days=PLANNER_MAX_DATES - 1)
    # "before Friday" ends the day before; "by Friday" includes it. Never earlier than today.
    deadline = re.search(rf"\b(before|by)\s+(?:the\s+end\s+of\s+)?({_DAY_WORDS}|(?:this |the )?week)\b", lower)
    if deadline:
        if "week" in deadline.group(2):
            return today, last
        day = _day(deadline.group(2), today)
        end = day - timedelta(days=1) if deadline.group(1) == "before" else day
        return today, min(max(end, today), last)
    if re.search(r"\bnext week\b", lower):
        monday = today + timedelta(days=7 - today.weekday())
        return monday, monday + timedelta(days=PLANNER_MAX_DATES - 1)
    if re.search(r"\bweekend\b", lower):
        if today.weekday() == 6:
            return today, today
        saturday = today + timedelta(days=(5 - today.weekday()) % 7)
        return saturday, saturday + timedelta(days=1)
    if re.search(r"\bweek\b", lower):
        return today, last
    if re.search(r"\btomorrow\b", lower):
        tomorrow = today + timedelta(days=1)
        return tomorrow, tomorrow
    for name in _WEEKDAY_NAMES:
        if re.search(rf"\b{name}\b", lower):
            day = _day(name, today)
            return day, day
    if re.search(r"\b(today|tonight|my day|(this |my )?(morning|afternoon|evening))\b", lower):
        return today, today
    # "Schedule my tasks" or "can I finish it?" with no date: the planner's whole window.
    return today, last
