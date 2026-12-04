package ca.takatak.foodhub.tablet

import android.content.Context
import android.content.SharedPreferences
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

enum class PrinterType { NONE, BLUETOOTH, NETWORK }

/** A ticket this tablet claimed but could not print yet (printer off, paper out): retried at every poll. */
data class PendingTicket(val id: String, val number: String, val ticket: String, val since: Long, val attempts: Int, val cancelScope: CancelClaimScope? = null) {
    val isCancellation: Boolean get() = cancelScope != null || id.endsWith(":cancel")
}

/** The tablet's settings (Settings screen) and its small local state. App-private storage only. */
class Prefs internal constructor(private val sp: SharedPreferences) {
    constructor(context: Context) : this(context.applicationContext.getSharedPreferences("foodhub_tablet", Context.MODE_PRIVATE))

    init {
        synchronized(LOCK) {
            // Move cancellations out of the queue understood by earlier APKs, even before the first poll.
            val legacy = decodePending("pending")
            if (legacy.any { it.isCancellation }) {
                sp.edit().putPending(readPending(legacy)).commit()
            }
        }
    }

    var kitchenUrl: String
        get() = sp.getString("kitchen_url", null)?.takeIf { it.isNotBlank() } ?: BuildConfig.DEFAULT_KITCHEN_URL
        set(v) = sp.edit().putString("kitchen_url", v.trim()).apply()

    /** Kitchen code for the print queue; blank = the one the server knows (enrolled tablet, one-kitchen person). */
    var location: String
        get() = sp.getString("location", "") ?: ""
        set(v) = sp.edit().putString("location", v.trim().uppercase()).apply()

    var printerType: PrinterType
        get() = runCatching { PrinterType.valueOf(sp.getString("printer_type", "NONE") ?: "NONE") }.getOrDefault(PrinterType.NONE)
        set(v) = sp.edit().putString("printer_type", v.name).apply()

    var bluetoothAddress: String
        get() = sp.getString("bt_address", "") ?: ""
        set(v) = sp.edit().putString("bt_address", v).apply()

    var bluetoothName: String
        get() = sp.getString("bt_name", "") ?: ""
        set(v) = sp.edit().putString("bt_name", v).apply()

    var printerHost: String
        get() = sp.getString("printer_host", "") ?: ""
        set(v) = sp.edit().putString("printer_host", v.trim()).apply()

    var printerPort: Int
        get() = sp.getInt("printer_port", 9100)
        set(v) = sp.edit().putInt("printer_port", v).apply()

    /** 58 or 80 (mm). */
    var paper: Int
        get() = if (sp.getInt("paper", 80) == 58) 58 else 80
        set(v) = sp.edit().putInt("paper", if (v == 58) 58 else 80).apply()

    var codePage: CodePage
        get() = runCatching { CodePage.valueOf(sp.getString("code_page", "CP858") ?: "CP858") }.getOrDefault(CodePage.CP858)
        set(v) = sp.edit().putString("code_page", v.name).apply()

    var autoPrint: Boolean
        get() = sp.getBoolean("auto_print", true)
        set(v) = sp.edit().putBoolean("auto_print", v).apply()

    var sound: Boolean
        get() = sp.getBoolean("sound", true)
        set(v) = sp.edit().putBoolean("sound", v).apply()

    var startOnBoot: Boolean
        get() = sp.getBoolean("start_on_boot", true)
        set(v) = sp.edit().putBoolean("start_on_boot", v).apply()

    /** Alarm volume to the maximum while it rings (put back afterwards). */
    var maxVolume: Boolean
        get() = sp.getBoolean("max_volume", true)
        set(v) = sp.edit().putBoolean("max_volume", v).apply()

    /** French or English tickets. */
    var ticketLang: String
        get() = if (sp.getString("ticket_lang", "fr") == "en") "en" else "fr"
        set(v) = sp.edit().putString("ticket_lang", if (v == "en") "en" else "fr").apply()

    /**
     * This install's id for the print claims ("printed on this device"). Made once; making it also opens the first run
     * ([firstRun]): a new install, or the app's data wiped.
     */
    val deviceId: String
        get() = synchronized(LOCK) {
            sp.getString("device_id", null) ?: ("tab-" + UUID.randomUUID().toString().replace("-", "").take(20)).also { id ->
                sp.edit().putString("device_id", id).putBoolean("first_run", true).commit()
            }
        }

    /**
     * True from a new install (or a data wipe) until the first poll whose tickets were all handled. Meanwhile, what
     * another tablet of this kitchen already printed (the previous install) is neither printed nor rung again.
     */
    var firstRun: Boolean
        get() = deviceId.isNotEmpty() && sp.getBoolean("first_run", false) // reading deviceId first makes it on a new install
        set(v) { sp.edit().putBoolean("first_run", v).commit() }

    // since / seen / pending are written with commit(), not apply(): they are what keeps a ticket from printing twice
    // (or not at all) when Android kills the app, so they must be on disk before the next step.
    var since: String?
        get() = sp.getString("since", null)
        set(v) { sp.edit().putString("since", v).commit() }

    var seen: List<String>
        get() = (sp.getString("seen", "") ?: "").split('\n').filter { it.isNotBlank() }
        set(v) { sp.edit().putString("seen", v.joinToString("\n")).commit() }

    /** Adds ids to the seen list, kept bounded (QueueLogic.remember). */
    fun markSeen(vararg ids: String) {
        synchronized(LOCK) { seen = QueueLogic.remember(seen, ids.toList()) }
    }

    val pending: List<PendingTicket>
        get() = synchronized(LOCK) { readPending() }

    private fun decodePending(key: String): List<PendingTicket> {
        val rows = runCatching { JSONArray(sp.getString(key, "[]") ?: "[]") }.getOrNull() ?: return emptyList()
        return (0 until rows.length()).mapNotNull { index ->
            val row = rows.optJSONObject(index) ?: return@mapNotNull null
            val id = row.optString("id").takeIf { it.isNotBlank() } ?: return@mapNotNull null
            val ticket = row.opt("ticket") as? String ?: return@mapNotNull null
            val scope = row.optJSONObject("cancelScope")?.let { runCatching { CancelClaimScope.fromJson(it) }.getOrNull() }
            PendingTicket(id, row.optString("number"), ticket, row.optLong("since"), row.optInt("attempts"), scope)
        }
    }

    private fun readPending(legacy: List<PendingTicket> = decodePending("pending")): List<PendingTicket> {
        val tickets = legacy.associateByTo(linkedMapOf()) { it.id }
        // A durable scoped receipt takes precedence over an older copy of the same cancellation.
        for (ticket in decodePending("pending_cancellations")) tickets[ticket.id] = ticket
        val order = runCatching { JSONArray(sp.getString("pending_ticket_order", "[]") ?: "[]") }.getOrDefault(JSONArray())
        val ordered = (0 until order.length()).mapNotNull { tickets.remove(order.optString(it)) }
        return ordered + tickets.values
    }

    private fun encodePending(tickets: List<PendingTicket>): String = JSONArray().apply {
        tickets.forEach { put(JSONObject().put("id", it.id).put("number", it.number).put("ticket", it.ticket)
            .put("since", it.since).put("attempts", it.attempts).put("cancelScope", it.cancelScope?.toJson())) }
    }.toString()

    /** The legacy APK may rewrite ordinary tickets. Scoped cancellations and the interleaved order survive that write. */
    private fun SharedPreferences.Editor.putPending(tickets: List<PendingTicket>): SharedPreferences.Editor {
        val (cancellations, ordinary) = tickets.partition { it.isCancellation }
        val (scoped, unattributed) = cancellations.partition { it.cancelScope != null }
        putString("pending", encodePending(ordinary))
        if (scoped.isEmpty()) {
            remove("pending_cancellations")
            remove("pending_ticket_order")
        } else {
            putString("pending_cancellations", encodePending(scoped))
            putString("pending_ticket_order", JSONArray(tickets.map { it.id }).toString())
        }
        if (unattributed.isNotEmpty()) {
            // The signed kitchen is unknown. Ask for manual review without showing a reference in any kitchen.
            putBoolean("cancel_review_pending", true)
            putString("seen", QueueLogic.remember(seen, unattributed.map { it.id }).joinToString("\n"))
        }
        return this
    }

    /** The only way to change the waiting tickets: the watch loop and the printer thread both do, one at a time. */
    fun updatePending(change: (List<PendingTicket>) -> List<PendingTicket>) {
        synchronized(LOCK) {
            val next = change(readPending())
            sp.edit().putPending(next).commit()
        }
    }

    val cancelAttempts: List<CancelClaimAttempt>
        get() = synchronized(LOCK) { readCancelAttempts() }

    private fun readCancelAttempts(): List<CancelClaimAttempt> = try {
        val arr = JSONArray(sp.getString("cancel_claim_attempts", "[]") ?: "[]")
        (0 until arr.length()).map { CancelClaimAttempt.fromJson(arr.getJSONObject(it)) }
    } catch (e: Exception) { emptyList() }

    private fun SharedPreferences.Editor.putCancelAttempts(attempts: List<CancelClaimAttempt>): SharedPreferences.Editor =
        putString("cancel_claim_attempts", JSONArray().apply { attempts.forEach { put(it.toJson()) } }.toString())

    val cancelReviewPending: Boolean get() = sp.getBoolean("cancel_review_pending", false)

    private fun readCancelReviews(): List<CancelClaimReview> = try {
        val arr = JSONArray(sp.getString("cancel_claim_reviews", "[]") ?: "[]")
        (0 until arr.length()).map { CancelClaimReview.fromJson(arr.getJSONObject(it)) }
    } catch (e: Exception) { emptyList() }

    private fun SharedPreferences.Editor.putCancelReviews(reviews: List<CancelClaimReview>): SharedPreferences.Editor =
        putString("cancel_claim_reviews", JSONArray().apply { reviews.forEach { put(it.toJson()) } }.toString())

    private fun SharedPreferences.Editor.addCancelReviews(reviews: List<CancelClaimReview>): SharedPreferences.Editor =
        putCancelReviews((readCancelReviews() + reviews).distinctBy { it.scope to it.id }.sortedByDescending { it.shown }.takeLast(CancelClaimAttempt.MAX_ACTIVE * 2))
            .putBoolean("cancel_review_pending", true)

    fun cancelReviews(scope: CancelClaimScope?): List<CancelClaimReview> = synchronized(LOCK) { readCancelReviews().filter { it.scope == scope } }

    fun requestCancelReview(review: CancelClaimReview) { synchronized(LOCK) { sp.edit().addCancelReviews(listOf(review)).commit() } }

    fun markCancelReviewShown(shown: List<CancelClaimReview>) = synchronized(LOCK) {
        val shownSet = shown.toSet()
        sp.edit().putCancelReviews(readCancelReviews().map { if (it in shownSet) it.copy(shown = true) else it })
            .remove("cancel_review_pending").commit()
    }

    fun expirePendingCancellation(ticket: PendingTicket): Boolean = synchronized(LOCK) {
        val scope = ticket.cancelScope ?: return@synchronized false
        val waiting = readPending()
        val review = listOf(CancelClaimReview(scope, ticket.id, ticket.number))
        val committed = sp.edit().putPending(waiting - ticket).addCancelReviews(review).commit()
        if (!committed) sp.edit().putPending(waiting).addCancelReviews(review).commit()
        committed
    }

    /** Loads or saves this exact attempt before the first request. A full ledger never evicts another attempt. */
    fun stageCancelClaim(scope: CancelClaimScope, item: QueueItem, now: Long): CancelClaimAttempt? = synchronized(LOCK) {
        val before = readCancelAttempts()
        val attempt = CancelClaimAttempt.stage(before, scope, item, now) ?: return@synchronized null
        if (attempt in before) return@synchronized attempt
        if (!sp.edit().putCancelAttempts(before + attempt).commit()) {
            sp.edit().putCancelAttempts(before).commit()
            return@synchronized null
        }
        attempt
    }

    fun expireCancelClaims(now: Long) = synchronized(LOCK) {
        val before = readCancelAttempts()
        val fresh = before.filter { it.fresh(now) }
        val expired = before.filterNot { it.fresh(now) }.map { it.review() }
        if (expired.isNotEmpty() && !sp.edit().putCancelAttempts(fresh).addCancelReviews(expired).commit()) {
            sp.edit().putCancelAttempts(before).addCancelReviews(expired).commit()
        }
    }

    /** One disk transaction: move this exact receipt to pending+seen (or seen+review), then discard its attempt. */
    fun finishCancelClaim(attempt: CancelClaimAttempt, print: Boolean, review: Boolean, now: Long): CancelClaimResolution = synchronized(LOCK) {
        val before = readCancelAttempts()
        val oldPending = readPending()
        val oldSeen = seen
        val oldReview = cancelReviewPending
        val oldReferences = readCancelReviews()
        val next = CancelClaimAttempt.handoff(before, attempt, oldPending, oldSeen, print, review, now)
            ?: return@synchronized CancelClaimResolution.HANDLED
        val editor = sp.edit().putCancelAttempts(next.remaining).putPending(next.pending)
            .putString("seen", next.seen.joinToString("\n"))
        if (next.review) editor.addCancelReviews(listOf(attempt.review()))
        val committed = editor.commit()
        if (!committed) {
            // A failed SharedPreferences commit can still change the in-process copy. Keep the printer from seeing it.
            sp.edit().putCancelAttempts(before).putPending(oldPending)
                .putString("seen", oldSeen.joinToString("\n")).putCancelReviews(oldReferences).putBoolean("cancel_review_pending", oldReview).commit()
            return@synchronized CancelClaimResolution.RETRY
        }
        if (next.announce) CancelClaimResolution.ANNOUNCE else CancelClaimResolution.HANDLED
    }

    private companion object {
        /** One lock for every Prefs instance (they share the same file). */
        val LOCK = Any()
    }

    fun origin(): String? = QueueLogic.originOf(kitchenUrl)
    fun width(): Int = if (paper == 58) 32 else 42
}
