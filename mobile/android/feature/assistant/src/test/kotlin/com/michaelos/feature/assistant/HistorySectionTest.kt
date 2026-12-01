package com.michaelos.feature.assistant

import com.michaelos.core.model.Conversation
import org.junit.Assert.assertEquals
import org.junit.Test
import java.time.Instant
import java.time.OffsetDateTime
import java.time.ZoneId

class HistorySectionTest {
    private fun conversation(
        id: String,
        at: String,
    ) = Conversation(id, id, 2, OffsetDateTime.parse(at).toInstant(), null, Instant.EPOCH)

    @Test
    fun theLastSevenDaysAreThisWeekAndTheRestEarlierInOrder() {
        val now = OffsetDateTime.parse("2026-12-02T10:00:00+05:30").toInstant()
        val list =
            listOf(
                conversation("today", "2026-12-02T09:00:00+05:30"),
                conversation("sixDaysAgo", "2026-11-26T00:30:00+05:30"),
                conversation("sevenDaysAgo", "2026-11-25T23:30:00+05:30"),
            )
        val groups = HistorySection.group(list, now, ZoneId.of("Asia/Kolkata"))
        assertEquals(listOf(HistorySection.ThisWeek, HistorySection.Earlier), groups.map { it.first })
        assertEquals(listOf("today", "sixDaysAgo"), groups[0].second.map { it.id })
        assertEquals(listOf("sevenDaysAgo"), groups[1].second.map { it.id })
    }
}
