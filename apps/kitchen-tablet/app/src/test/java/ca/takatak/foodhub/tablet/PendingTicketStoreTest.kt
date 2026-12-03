package ca.takatak.foodhub.tablet

import android.content.SharedPreferences
import java.lang.reflect.Proxy
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PendingTicketStoreTest {
    private var failNextCommit = false
    private val storage = memoryPreferences()
    private val scope = CancelClaimScope("https://fixture.invalid", "fixture-install", "FIXTURE_A")
    private val now = 10_000L
    private val cancel = QueueItem("direct:fixture:cancel", "fixture", "direct", "cancel", "C1", null, false, "Cancellation")
    private val confirmed = PendingTicket(cancel.id, cancel.number, cancel.ticket, now, 0, scope)
    private val first = PendingTicket("direct:first:order", "O1", "First ticket", now, 0)
    private val last = PendingTicket("direct:last:order", "O2", "Last ticket", now, 0)

    @Test
    fun confirmedCancellationSurvivesAnOlderClientUpdatingItsOwnTickets() {
        val prefs = Prefs(storage)
        prefs.updatePending { it + first }
        val attempt = requireNotNull(prefs.stageCancelClaim(scope, cancel, now))
        assertEquals(CancelClaimResolution.ANNOUNCE, prefs.finishCancelClaim(attempt, print = true, review = false, now = now))
        prefs.updatePending { it + last }
        assertEquals(listOf(first.id, last.id), legacyIds())

        val retried = first.copy(attempts = 1)
        writeLegacy(retried, last)
        val reopened = Prefs(storage)
        assertEquals(listOf(retried, confirmed, last), reopened.pending)
        assertEquals(CancelClaimResolution.HANDLED, reopened.finishCancelClaim(attempt, print = true, review = false, now = now))
        assertEquals(listOf(retried, confirmed, last), reopened.pending)

        assertTrue(reopened.expirePendingCancellation(confirmed))
        val afterExpiry = Prefs(storage)
        assertEquals(listOf(retried, last), afterExpiry.pending)
        assertEquals(listOf(confirmed.id), afterExpiry.cancelReviews(scope).map { it.id })
        assertTrue(afterExpiry.cancelReviews(scope.copy(location = "FIXTURE_B")).isEmpty())
    }

    @Test
    fun failedHandoffRestoresTheAttemptAndOrdinaryQueueBeforeOneSuccessfulRetry() {
        val prefs = Prefs(storage)
        prefs.updatePending { it + first + last }
        val attempt = requireNotNull(prefs.stageCancelClaim(scope, cancel, now))
        failNextCommit = true
        assertEquals(CancelClaimResolution.RETRY, prefs.finishCancelClaim(attempt, print = true, review = false, now = now))
        assertEquals(listOf(first, last), prefs.pending)
        assertEquals(listOf(first.id, last.id), legacyIds())

        val reopened = Prefs(storage)
        assertEquals(listOf(attempt), reopened.cancelAttempts)
        assertFalse(cancel.id in reopened.seen)
        assertEquals(CancelClaimResolution.ANNOUNCE, reopened.finishCancelClaim(attempt, print = true, review = false, now = now))
        assertEquals(CancelClaimResolution.HANDLED, reopened.finishCancelClaim(attempt, print = true, review = false, now = now))
        val afterRetry = Prefs(storage)
        assertEquals(listOf(first, last, confirmed), afterRetry.pending)
        assertEquals(listOf(first.id, last.id), legacyIds())
        assertTrue(afterRetry.cancelAttempts.isEmpty())
        assertEquals(listOf(cancel.id), afterRetry.seen)
    }

    @Test
    fun mixedQueueMigratesAtStartupAndRaisesAGenericReviewForAnUnattributedCancellation() {
        val ambiguous = confirmed.copy(id = "platform:other:cancel", number = "C2", cancelScope = null)
        writeLegacy(first, confirmed, ambiguous, last)
        val migrated = Prefs(storage)
        assertEquals(listOf(first.id, last.id), legacyIds())
        assertEquals(listOf(first, confirmed, last), migrated.pending)
        assertTrue(migrated.cancelReviewPending)
        for (kitchen in listOf(scope, scope.copy(location = "FIXTURE_B"), null)) {
            assertTrue(migrated.cancelReviews(kitchen).isEmpty())
        }
        migrated.markCancelReviewShown(emptyList())
        assertFalse(Prefs(storage).cancelReviewPending)
    }

    @Test
    fun aDuplicateLegacyRowCannotReplaceAnAlreadyProtectedCancellation() {
        val prefs = Prefs(storage)
        val attempt = requireNotNull(prefs.stageCancelClaim(scope, cancel, now))
        prefs.finishCancelClaim(attempt, print = true, review = false, now = now)
        writeLegacy(confirmed.copy(number = "old number", ticket = "old body", cancelScope = null))
        val migrated = Prefs(storage)
        assertEquals(listOf(confirmed), migrated.pending)
        assertTrue(legacyIds().isEmpty())
    }

    // The on-disk format read by the published Android client.
    private fun writeLegacy(vararg rows: PendingTicket) {
        val json = JSONArray()
        for (row in rows) {
            val item = JSONObject().put("id", row.id).put("number", row.number).put("ticket", row.ticket)
                .put("since", row.since).put("attempts", row.attempts)
            row.cancelScope?.let { item.put("cancelScope", it.toJson()) }
            json.put(item)
        }
        storage.edit().putString("pending", json.toString()).commit()
    }

    private fun legacyIds(): List<String> {
        val rows = JSONArray(storage.getString("pending", "[]"))
        return (0 until rows.length()).map { rows.getJSONObject(it).getString("id") }
    }

    // A fresh editor buffers its changes until commit, as the real SharedPreferences implementation does.
    private fun memoryPreferences(): SharedPreferences {
        val values = mutableMapOf<String, Any?>()
        fun editor(): SharedPreferences.Editor {
            val changes = mutableMapOf<String, Any?>()
            val type = SharedPreferences.Editor::class.java
            return type.cast(Proxy.newProxyInstance(type.classLoader, arrayOf(type)) { proxy, method, args ->
                when (method.name) {
                    "putString", "putBoolean" -> { changes[args[0] as String] = args[1]; proxy }
                    "remove" -> { changes[args[0] as String] = null; proxy }
                    "commit" -> {
                        for ((key, value) in changes) {
                            if (value == null) values.remove(key) else values[key] = value
                        }
                        changes.clear()
                        // Android updates its in-process values before attempting the disk write.
                        val saved = !failNextCommit
                        failNextCommit = false
                        saved
                    }
                    else -> error("Unexpected editor method: ${method.name}")
                }
            })
        }
        val type = SharedPreferences::class.java
        return type.cast(Proxy.newProxyInstance(type.classLoader, arrayOf(type)) { _, method, args ->
            when (method.name) {
                "edit" -> editor()
                "getString", "getBoolean" -> values[args[0]] ?: args[1]
                "contains" -> values.containsKey(args[0])
                else -> error("Unexpected preferences method: ${method.name}")
            }
        })
    }
}
