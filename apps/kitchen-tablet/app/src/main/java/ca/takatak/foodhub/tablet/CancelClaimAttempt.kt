package ca.takatak.foodhub.tablet

import org.json.JSONObject
import java.time.Instant
import java.util.UUID

/** The local installation and resolved kitchen of a successful signed queue read. No credentials are stored. */
data class CancelClaimScope(val origin: String, val deviceId: String, val location: String) {
    fun toJson() = JSONObject().put("origin", origin).put("deviceId", deviceId).put("location", location)

    companion object {
        fun fromJson(o: JSONObject) = CancelClaimScope(o.getString("origin"), o.getString("deviceId"), o.getString("location"))
    }
}

enum class CancelClaimResolution { RETRY, HANDLED, ANNOUNCE }

data class CancelClaimHandoff(val remaining: List<CancelClaimAttempt>, val pending: List<PendingTicket>, val seen: List<String>, val announce: Boolean, val review: Boolean)

data class CancelClaimReview(val scope: CancelClaimScope, val id: String, val number: String, val shown: Boolean = false) {
    fun toJson() = JSONObject().put("scope", scope.toJson()).put("id", id).put("number", number).put("shown", shown)

    companion object {
        fun fromJson(o: JSONObject) = CancelClaimReview(CancelClaimScope.fromJson(o.getJSONObject("scope")), o.getString("id"), o.getString("number"), o.optBoolean("shown"))
    }
}

/** A cancellation may vanish from GET once claimed, even if the tablet never received the response. */
data class CancelClaimAttempt(val scope: CancelClaimScope, val item: QueueItem, val token: String, val startedAt: Long) {
    fun fresh(now: Long): Boolean = now - startedAt in 0L..QueueLogic.PAPER_MAX_MS
    fun review() = CancelClaimReview(scope, item.id, item.number)

    fun toJson() = JSONObject().put("scope", scope.toJson()).put("token", token).put("startedAt", startedAt)
        .put("id", item.id).put("orderId", item.orderId).put("source", item.source)
        .put("number", item.number).put("ticket", item.ticket).put("at", item.at)

    companion object {
        const val MAX_ACTIVE = 32
        private const val MAX_TICKET_CHARS = 8192
        private val uuidV4 = Regex("[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}")

        fun validToken(token: String): Boolean = uuidV4.matches(token)

        fun stage(existing: List<CancelClaimAttempt>, scope: CancelClaimScope, item: QueueItem, now: Long): CancelClaimAttempt? {
            val same = existing.firstOrNull { it.scope == scope && it.item.id == item.id }
            if (same != null) return same.takeIf { it.fresh(now) }
            if (existing.size >= MAX_ACTIVE || !validItem(item)) return null
            return CancelClaimAttempt(scope, item.copy(brandName = null, printed = false, printedElsewhere = null), UUID.randomUUID().toString(), now)
        }

        fun fromJson(o: JSONObject): CancelClaimAttempt {
            val item = QueueItem(o.getString("id"), o.getString("orderId"), o.getString("source"), "cancel", o.getString("number"),
                null, false, o.getString("ticket"), at = o.opt("at") as? String)
            val token = o.getString("token")
            require(validItem(item) && validToken(token))
            return CancelClaimAttempt(CancelClaimScope.fromJson(o.getJSONObject("scope")), item, token, o.getLong("startedAt"))
        }

        private fun validItem(item: QueueItem): Boolean = item.kind == "cancel" && item.source in setOf("platform", "direct") &&
            item.orderId.length in 1..120 && item.id == "${item.source}:${item.orderId}:cancel" && item.ticket.length in 1..MAX_TICKET_CHARS

        /** A second success for a consumed attempt cannot add a spool entry or sound another alert. */
        fun handoff(attempts: List<CancelClaimAttempt>, expected: CancelClaimAttempt, pending: List<PendingTicket>, seen: List<String>,
            print: Boolean, review: Boolean, now: Long): CancelClaimHandoff? {
            val saved = attempts.firstOrNull { it.token == expected.token && it.scope == expected.scope && it.item.id == expected.item.id } ?: return null
            val item = saved.item
            val tooOld = print && !saved.fresh(now)
            val announce = print && !tooOld && item.id !in seen && pending.none { it.id == item.id }
            val orderId = QueueLogic.orderTicketId(item.id)
            val waiting = when {
                !announce -> pending
                pending.any { it.id == orderId } -> pending.filterNot { it.id == orderId }
                else -> pending + PendingTicket(item.id, item.number, item.ticket, saved.startedAt, 0, saved.scope)
            }
            return CancelClaimHandoff(attempts - saved, waiting, QueueLogic.remember(seen, listOf(item.id)), announce, review || tooOld)
        }

        /** Restore only attempts from the current signed kitchen. The queue's ordinary order keeps its relative position. */
        fun restore(items: List<QueueItem>, attempts: List<CancelClaimAttempt>, scope: CancelClaimScope, now: Long): List<QueueItem> {
            val visible = items.map { it.id }.toSet()
            val missing = attempts.filter { it.scope == scope && it.fresh(now) && it.item.id !in visible }
                .map { it.item }.sortedBy { time(it) ?: Instant.MIN }
            if (missing.isEmpty()) return items
            return buildList {
                var cursor = 0
                for (item in items) {
                    val at = time(item)
                    while (cursor < missing.size && (at == null || (time(missing[cursor]) ?: Instant.MIN) <= at)) add(missing[cursor++])
                    add(item)
                }
                addAll(missing.drop(cursor))
            }
        }

        private fun time(item: QueueItem): Instant? = item.at?.let { runCatching { Instant.parse(it) }.getOrNull() }
    }
}
