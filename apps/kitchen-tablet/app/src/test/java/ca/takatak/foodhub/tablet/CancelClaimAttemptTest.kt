package ca.takatak.foodhub.tablet

import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class CancelClaimAttemptTest {
    private val scope = CancelClaimScope("https://local-fixture.invalid", "tab-fixture123", "FIXTURE_KITCHEN")
    private val now = 10_000_000L
    private val cancel = QueueItem("direct:fixture:cancel", "fixture", "direct", "cancel", "#1", "Brand", false, "Cancel ticket",
        false, "2026-11-30T12:02:00Z")

    @Test
    fun durableAttemptKeepsItsScopeTokenAndRenderAcrossRestart() {
        val staged = CancelClaimAttempt.stage(emptyList(), scope, cancel, now)!!
        val saved = CancelClaimAttempt.fromJson(JSONObject(staged.toJson().toString()))
        val retry = CancelClaimAttempt.stage(listOf(saved), scope, cancel.copy(ticket = "Different render"), now + 1000)!!
        assertEquals(staged, saved)
        assertEquals(staged.token, retry.token)
        assertEquals(cancel.ticket, retry.item.ticket)
        assertTrue(CancelClaimAttempt.validToken(retry.token))
    }

    @Test
    fun missingCancelReturnsInOrderOnlyForThatScopeAndInstallation() {
        val attempt = CancelClaimAttempt.stage(emptyList(), scope, cancel, now)!!
        val older = cancel.copy(id = "direct:older:order", kind = "order", at = "2026-11-30T12:01:00Z")
        val newer = cancel.copy(id = "direct:newer:order", kind = "order", at = "2026-11-30T12:03:00Z")
        val queue = listOf(older, newer)
        val exact = CancelClaimAttempt.restore(queue, listOf(attempt), scope, now + 1000)
        assertEquals(listOf(older.id, cancel.id, newer.id), exact.map { it.id })
        assertEquals(listOf(older.id, cancel.id, newer.id), CancelClaimAttempt.restore(listOf(older, cancel, newer), listOf(attempt), scope, now + 1000).map { it.id })
        for (changed in listOf(scope.copy(origin = "https://other-fixture.invalid"), scope.copy(deviceId = "tab-fixture987"), scope.copy(location = "OTHER"))) {
            assertEquals(queue, CancelClaimAttempt.restore(queue, listOf(attempt), changed, now + 1000))
        }
        assertEquals(queue, CancelClaimAttempt.restore(queue, emptyList(), scope, now + 1000))
    }

    @Test
    fun repeatedPositiveAcknowledgementOnlyAddsOneWaitingTicketAndOneAlert() {
        val attempt = CancelClaimAttempt.stage(emptyList(), scope, cancel, now)!!
        val first = CancelClaimAttempt.handoff(listOf(attempt), attempt, emptyList(), emptyList(), print = true, review = false, now = now + 1000)!!
        assertEquals(listOf(cancel.id), first.seen)
        assertEquals(listOf(cancel.id), first.pending.map { it.id })
        assertEquals(now, first.pending.single().since)
        assertEquals(scope, first.pending.single().cancelScope)
        assertTrue(first.announce)
        assertNull(CancelClaimAttempt.handoff(first.remaining, attempt, first.pending, first.seen, print = true, review = false, now = now + 2000))
        val alreadyWaiting = CancelClaimAttempt.handoff(listOf(attempt), attempt, first.pending, emptyList(), print = true, review = false, now = now + 2000)!!
        assertEquals(first.pending, alreadyWaiting.pending)
        assertFalse(alreadyWaiting.announce)
    }

    @Test
    fun oldAcknowledgementLeavesReviewInsteadOfRefreshingThePaperAge() {
        val attempt = CancelClaimAttempt.stage(emptyList(), scope, cancel, now)!!
        val expired = now + QueueLogic.PAPER_MAX_MS + 1
        assertTrue(CancelClaimAttempt.restore(emptyList(), listOf(attempt), scope, expired).isEmpty())
        val late = CancelClaimAttempt.handoff(listOf(attempt), attempt, emptyList(), emptyList(), print = true, review = false, now = expired)!!
        assertTrue(late.review)
        assertTrue(late.pending.isEmpty())
        assertFalse(late.announce)
        assertEquals(listOf(cancel.id), late.seen)
    }

    @Test
    fun capacityDoesNotEvictAnUnconfirmedCancellationOrProduceNewTokensForExistingOnes() {
        val attempts = (0 until CancelClaimAttempt.MAX_ACTIVE).map { n ->
            CancelClaimAttempt.stage(emptyList(), scope, cancel.copy(id = "direct:fixture$n:cancel", orderId = "fixture$n"), now)!!
        }
        assertNull(CancelClaimAttempt.stage(attempts, scope, cancel, now + 1000))
        assertEquals(attempts.first(), CancelClaimAttempt.stage(attempts, scope, attempts.first().item, now + 1000))
    }

    @Test
    fun cancellationNoneIsInferredFromQueuePrintedFlagOrLegacyRefusal() {
        val steps = QueueLogic.plan(listOf(cancel.copy(printed = true)), emptySet(), emptySet(), print = true, firstRun = false)
        assertEquals(Step.CLAIM, steps.single().step)
        val saved = CancelClaimAttempt.stage(emptyList(), scope, cancel, now)!!
        val review = CancelClaimAttempt.handoff(listOf(saved), saved, emptyList(), emptyList(), print = false, review = true, now = now + 1000)!!
        assertTrue(review.review)
        assertFalse(review.announce)
        assertTrue(review.pending.isEmpty())
    }

    @Test
    fun parentTicketIsDroppedOnlyWithConfirmedCancellation() {
        val saved = CancelClaimAttempt.stage(emptyList(), scope, cancel, now)!!
        val original = PendingTicket(QueueLogic.orderTicketId(cancel.id), "#1", "Original ticket", now, 0)
        val refused = CancelClaimAttempt.handoff(listOf(saved), saved, listOf(original), emptyList(), print = false, review = true, now = now + 1000)!!
        assertEquals(listOf(original), refused.pending)
        assertFalse(refused.announce)
        val confirmed = CancelClaimAttempt.handoff(listOf(saved), saved, listOf(original), emptyList(), print = true, review = false, now = now + 1000)!!
        assertTrue(confirmed.pending.isEmpty())
        assertTrue(confirmed.announce)
    }

    @Test
    fun changingToRingOnlyStillLooksUpTheHiddenAttemptAndKeepsItOffPaper() {
        val saved = CancelClaimAttempt.stage(emptyList(), scope, cancel, now)!!
        val hidden = CancelClaimAttempt.restore(emptyList(), listOf(saved), scope, now + 1000)
        assertEquals(Step.CLAIM, QueueLogic.plan(hidden, emptySet(), emptySet(), print = false, firstRun = false, restoredCancels = setOf(cancel.id)).single().step)
        assertEquals(Step.RING, QueueLogic.plan(listOf(cancel), emptySet(), emptySet(), print = false, firstRun = false).single().step)
        val outcome = CancelClaimAttempt.handoff(listOf(saved), saved, emptyList(), emptyList(), print = false, review = true, now = now + 1000)!!
        assertTrue(outcome.review)
        assertEquals("#1", saved.review().number)
        assertTrue(outcome.pending.isEmpty())
        assertTrue(outcome.remaining.isEmpty())
    }
}
