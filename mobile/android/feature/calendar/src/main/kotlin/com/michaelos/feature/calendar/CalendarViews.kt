package com.michaelos.feature.calendar

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.michaelos.core.designsystem.component.MichaelIcons
import com.michaelos.core.designsystem.theme.MichaelRadius
import com.michaelos.core.designsystem.theme.MichaelSize
import com.michaelos.core.designsystem.theme.MichaelSpace
import com.michaelos.core.designsystem.theme.MichaelText
import com.michaelos.core.designsystem.theme.MichaelTextStyle
import com.michaelos.core.designsystem.theme.MichaelTheme
import com.michaelos.core.model.CalendarEvent
import java.time.LocalDate

/** Habits with no time of day, above the grid or under a day in the week list. */
@Composable
internal fun HabitChips(habits: List<CalendarHabit>) {
    val colors = MichaelTheme.colors
    val kind = stringResource(R.string.calendar_habit)
    Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(MichaelSpace.sm)) {
        habits.forEach { habit ->
            val state = habitStateLabel(habit.state)
            Row(
                Modifier
                    .heightIn(min = MichaelSpace.xxl)
                    .background(colors.raise, CircleShape)
                    .border(1.dp, colors.border, CircleShape)
                    .padding(horizontal = MichaelSpace.md)
                    .clearAndSetSemantics { contentDescription = "${habit.title}, $kind, $state" },
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(MichaelSpace.xs),
            ) {
                Box(
                    Modifier
                        .size(MichaelSpace.md)
                        .border(MichaelSpace.xs / 2, habitStateColor(habit.state), CircleShape)
                        .background(
                            if (habit.state ==
                                CalendarHabit.State.Done
                            ) {
                                habitStateColor(habit.state)
                            } else {
                                Color.Transparent
                            },
                            CircleShape,
                        ),
                )
                MichaelText(habit.title, MichaelTextStyle.Label, colors.text, maxLines = 1)
            }
        }
    }
}

/** The week as a list: each day's habits and events. A day's heading opens it in the day view. */
@Composable
internal fun WeekAgenda(
    content: CalendarContent,
    onEdit: (CalendarEvent) -> Unit,
    onOpenDay: (LocalDate) -> Unit,
    modifier: Modifier = Modifier,
) {
    val colors = MichaelTheme.colors
    LazyColumn(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(MichaelSpace.md)) {
        items(CalendarWeek.containing(content.day).days, key = { it.toString() }) { date ->
            val events = content.eventsOn(date)
            val habits = content.habitsOn(date)
            Column(verticalArrangement = Arrangement.spacedBy(MichaelSpace.sm)) {
                val hint = stringResource(R.string.calendar_week_open_day)
                Row(
                    Modifier
                        .fillMaxWidth()
                        .heightIn(min = MichaelSize.checkTouch)
                        .clickable(role = Role.Button, onClickLabel = hint) { onOpenDay(date) }
                        .semantics { heading() },
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    MichaelText(
                        CalendarFormat.fullDate(date),
                        MichaelTextStyle.Heading,
                        if (date == content.today) colors.atext else colors.text,
                        Modifier.weight(1f),
                    )
                    Image(MichaelIcons.chevronRight, null, Modifier.size(MichaelSize.check), colorFilter = ColorFilter.tint(colors.faint))
                }
                if (habits.isNotEmpty()) HabitChips(habits)
                if (events.isEmpty() && habits.isEmpty()) {
                    MichaelText(stringResource(R.string.calendar_week_empty), MichaelTextStyle.Caption, colors.faint)
                }
                events.forEach { event -> EventRow(event, content.clock) { onEdit(event) } }
            }
        }
    }
}

@Composable
private fun EventRow(
    event: CalendarEvent,
    clock: ZonedClock,
    onClick: () -> Unit,
) {
    val colors = MichaelTheme.colors
    val kind = EventKind.of(event.eventType).label()
    Row(
        Modifier
            .fillMaxWidth()
            .background(colors.raise, RoundedCornerShape(MichaelRadius.button))
            .clickable(role = Role.Button, onClick = onClick)
            .padding(MichaelSpace.md),
        horizontalArrangement = Arrangement.spacedBy(MichaelSpace.md),
    ) {
        MichaelText(
            CalendarFormat.time(event.startAt, clock),
            MichaelTextStyle.Caption,
            colors.muted,
            Modifier.width(MichaelSize.calendarGutter),
        )
        Column(Modifier.weight(1f)) {
            MichaelText(event.title, MichaelTextStyle.Label, colors.text, maxLines = 2)
            MichaelText("${CalendarFormat.range(event.startAt, event.endAt, clock)} · $kind", MichaelTextStyle.Caption, colors.muted)
        }
    }
}

/** The month as a grid of days, each with a mark per event (at most three). Tapping a day opens it. */
@Composable
internal fun MonthGrid(
    content: CalendarContent,
    month: CalendarMonth,
    onPick: (LocalDate) -> Unit,
    modifier: Modifier = Modifier,
) {
    val colors = MichaelTheme.colors
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(MichaelSpace.xs)) {
        Row(Modifier.clearAndSetSemantics {}) {
            CalendarWeek.containing(month.first).days.forEach { date ->
                MichaelText(
                    CalendarFormat.weekdayShort(date),
                    MichaelTextStyle.Caption,
                    colors.faint,
                    Modifier.weight(1f),
                    textAlign = TextAlign.Center,
                )
            }
        }
        LazyVerticalGrid(GridCells.Fixed(DAYS_PER_WEEK.toInt()), verticalArrangement = Arrangement.spacedBy(MichaelSpace.xs)) {
            items(month.days, key = { it.toString() }) { date -> MonthCell(content, month, date) { onPick(date) } }
        }
    }
}

@Composable
private fun MonthCell(
    content: CalendarContent,
    month: CalendarMonth,
    date: LocalDate,
    onClick: () -> Unit,
) {
    val colors = MichaelTheme.colors
    val events = content.eventsOn(date)
    val habits = content.habitsOn(date)
    val picked = date == content.day
    val label =
        listOf(
            CalendarFormat.fullDate(date),
            pluralStringResource(R.plurals.calendar_month_events, events.size, events.size),
            pluralStringResource(R.plurals.calendar_month_habits, habits.size, habits.size),
        ).joinToString(", ")
    Column(
        Modifier
            .heightIn(min = MichaelSize.weekDay)
            .clickable(role = Role.Button, onClick = onClick)
            .semantics {
                contentDescription = label
                selected = picked
            },
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(MichaelSpace.xs),
    ) {
        Box(
            Modifier.size(MichaelSpace.xxl).background(if (picked) colors.fill else Color.Transparent, CircleShape),
            contentAlignment = Alignment.Center,
        ) {
            val color =
                when {
                    picked -> colors.onfill
                    date == content.today -> colors.atext
                    month.contains(date) -> colors.text
                    else -> colors.faint
                }
            MichaelText(date.dayOfMonth.toString(), MichaelTextStyle.Label, color)
        }
        Row(horizontalArrangement = Arrangement.spacedBy(MichaelSpace.xs / 2), verticalAlignment = Alignment.CenterVertically) {
            events.take(MARKS).forEach { event ->
                Box(Modifier.size(MichaelSpace.xs).background(markColor(EventKind.of(event.eventType)), CircleShape))
            }
            if (events.size > MARKS) MichaelText("+${events.size - MARKS}", MichaelTextStyle.Caption, colors.faint)
        }
    }
}

@Composable
private fun markColor(kind: EventKind): Color =
    when (kind) {
        EventKind.Commitment -> MichaelTheme.colors.info
        EventKind.Session -> MichaelTheme.colors.accent
        EventKind.Unavailable -> MichaelTheme.colors.faint
    }

@Composable
internal fun habitStateLabel(state: CalendarHabit.State): String =
    stringResource(
        when (state) {
            CalendarHabit.State.Done -> R.string.calendar_habit_done
            CalendarHabit.State.Due -> R.string.calendar_habit_due
            CalendarHabit.State.Missed -> R.string.calendar_habit_missed
            CalendarHabit.State.Upcoming, CalendarHabit.State.Unknown -> R.string.calendar_habit_scheduled
        },
    )

@Composable
internal fun habitStateColor(state: CalendarHabit.State): Color =
    when (state) {
        CalendarHabit.State.Done -> MichaelTheme.colors.atext
        CalendarHabit.State.Due -> MichaelTheme.colors.warn
        CalendarHabit.State.Missed -> MichaelTheme.colors.danger
        CalendarHabit.State.Upcoming, CalendarHabit.State.Unknown -> MichaelTheme.colors.muted
    }

@Composable
internal fun modeLabel(mode: CalendarMode): String =
    stringResource(
        when (mode) {
            CalendarMode.Day -> R.string.calendar_mode_day
            CalendarMode.Week -> R.string.calendar_mode_week
            CalendarMode.Month -> R.string.calendar_mode_month
        },
    )

private const val MARKS = 3
