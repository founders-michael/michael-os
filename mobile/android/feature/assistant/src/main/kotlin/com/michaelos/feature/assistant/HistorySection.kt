package com.michaelos.feature.assistant

import com.michaelos.core.model.Conversation
import java.time.Instant
import java.time.ZoneId

/**
 * The History mock's two groups: conversations last used in the seven days ending today, then everything older. The
 * list arrives newest first, so each group keeps that order.
 */
enum class HistorySection {
    ThisWeek,
    Earlier,
    ;

    companion object {
        fun group(
            conversations: List<Conversation>,
            now: Instant,
            zone: ZoneId = ZoneId.systemDefault(),
        ): List<Pair<HistorySection, List<Conversation>>> {
            val start =
                now
                    .atZone(zone)
                    .toLocalDate()
                    .minusDays(DAYS_BEFORE_TODAY)
                    .atStartOfDay(zone)
                    .toInstant()
            val (recent, older) = conversations.partition { (it.lastMessageAt ?: it.createdAt) >= start }
            return listOf(ThisWeek to recent, Earlier to older).filter { it.second.isNotEmpty() }
        }

        private const val DAYS_BEFORE_TODAY = 6L
    }
}
