package ca.takatak.foodhub.tablet

import android.annotation.SuppressLint
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.wifi.WifiManager
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.webkit.CookieManager
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import java.time.LocalTime
import java.time.format.DateTimeFormatter
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Foreground service that listens for orders even with the screen off: every 15 s it reads Food Hub's print queue
 * with the WebView's cookies, claims each new ticket (POST …/printed: written and read back on the server, so never
 * twice), prints it on the tablet's printer, and rings the loud alarm until someone taps the screen.
 * A won claim is written to the waiting list (Prefs.pending, on disk) BEFORE it goes to the printer and leaves it
 * only once printed: a printer error or the app being killed never loses a ticket; it is retried for 2 hours.
 * An order with a lost acknowledgement is recovered from the queue. A cancellation retries its saved attempt.
 */
class OrderWatchService : Service() {

    companion object {
        const val ACTION_START = "ca.takatak.foodhub.tablet.START"
        const val ACTION_STOP_ALARM = "ca.takatak.foodhub.tablet.STOP_ALARM"
        const val ACTION_POLL_NOW = "ca.takatak.foodhub.tablet.POLL_NOW"
        private const val CH_WATCH = "watch"
        private const val CH_ORDERS = "orders_alarm"
        private const val CH_PRINTER = "printer"
        private const val ID_WATCH = 1
        private const val ID_ORDER = 2
        private const val ID_PRINTER = 3
        private const val POLL_SECONDS = 15L
        private const val ID_CANCELLATION_REVIEW = 4

        /** Last poll result, shown in Settings. */
        @Volatile var status: String = ""

        fun start(context: Context) {
            runCatching { ContextCompat.startForegroundService(context, Intent(context, OrderWatchService::class.java).setAction(ACTION_START)) }
        }

        fun send(context: Context, action: String) {
            runCatching { context.startService(Intent(context, OrderWatchService::class.java).setAction(action)) }
        }

        fun stopAlarm(context: Context) {
            Alarm.stop(context)
            runCatching { NotificationManagerCompat.from(context).cancel(ID_ORDER) }
        }
    }

    private lateinit var prefs: Prefs
    private var poller: ScheduledExecutorService? = null
    private var wakeLock: PowerManager.WakeLock? = null
    private var wifiLock: WifiManager.WifiLock? = null
    private val main = Handler(Looper.getMainLooper())
    private val draining = AtomicBoolean(false)
    private data class CancelContext(val scope: CancelClaimScope, val requestedKitchen: String)
    @Volatile private var cancelContext: CancelContext? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        prefs = Prefs(this)
        createChannels()
        goForeground(getString(R.string.watch_starting))
        acquireLocks()
        // After a (re)start the first poll uses the server's default window (15 minutes): no pile of old tickets in the
        // morning, and the claims already made stop any reprint (after a reinstall: printedElsewhere, Prefs.firstRun).
        prefs.since = null
        poller = Executors.newSingleThreadScheduledExecutor().also { it.scheduleWithFixedDelay({ safePoll() }, 1, POLL_SECONDS, TimeUnit.SECONDS) }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        // Every startForegroundService() call is answered with startForeground(), even when already running.
        goForeground(status.ifBlank { getString(R.string.watch_starting) })
        when (intent?.action) {
            ACTION_STOP_ALARM -> stopAlarm(this)
            ACTION_POLL_NOW -> poller?.execute { safePoll() }
        }
        return START_STICKY
    }

    private fun goForeground(text: String) {
        ServiceCompat.startForeground(
            this, ID_WATCH, watchNotification(text),
            if (Build.VERSION.SDK_INT >= 29) ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC else 0,
        )
    }

    override fun onDestroy() {
        poller?.shutdownNow()
        Alarm.stop(this)
        runCatching { wakeLock?.release() }
        runCatching { wifiLock?.release() }
        super.onDestroy()
    }

    // ------------------------------------------------------------------ polling

    private fun safePoll() {
        prefs.expireCancelClaims(System.currentTimeMillis())
        try { poll() } catch (e: Throwable) { setStatus(getString(R.string.status_offline, e.message ?: e.javaClass.simpleName)) }
        // Waiting tickets go to the printer even when Food Hub cannot be reached.
        drainPending()
        showCancelReview()
    }

    private fun poll() {
        val origin = prefs.origin() ?: return setStatus(getString(R.string.status_bad_url))
        val requestedKitchen = prefs.location
        val deviceId = prefs.deviceId
        val api = FoodHubApi(origin, { cookieFor(origin) }, "FoodHubTablet/${BuildConfig.VERSION_NAME} (Android ${Build.VERSION.RELEASE})")
        val queue = try {
            api.queue(prefs.since, requestedKitchen, deviceId, prefs.paper, prefs.ticketLang)
        } catch (e: FoodHubApi.ApiError) {
            if (e.status == 401 || e.status == 403 || e.needLocation) cancelContext = null
            return setStatus(when {
                e.status == 401 -> getString(R.string.status_signed_out)
                e.needLocation -> getString(R.string.status_need_location)
                e.status == 0 -> getString(R.string.status_offline, e.message ?: "")
                else -> "HTTP ${e.status} : ${e.message}"
            })
        }
        val context = queue.location?.takeIf { requestedKitchen.isBlank() || it == requestedKitchen }
            ?.let { CancelContext(CancelClaimScope(origin, deviceId, it), requestedKitchen) }
        cancelContext = context
        val autoPrint = QueueLogic.shouldPrint(prefs.autoPrint, prefs.printerType)
        val savedCancels = prefs.cancelAttempts.filter { it.scope == context?.scope }
        val tickets = if (context != null && currentCancelContext(context.scope)) {
            CancelClaimAttempt.restore(queue.items, savedCancels, context.scope, System.currentTimeMillis())
        } else queue.items
        val pendingIds = prefs.pending.map { it.id }.toSet()
        val firstRun = prefs.firstRun
        val liveIds = queue.items.map { it.id }.toSet()
        val restored = savedCancels.map { it.item.id }.filter { it !in liveIds }.toSet()
        val plan = QueueLogic.plan(tickets, prefs.seen.toSet(), pendingIds, autoPrint, firstRun, restored)
        // A cancelled order whose ticket still waits for the printer (no paper, printer off): never print it now.
        val dropped = QueueLogic.cancelledPending(queue.items, pendingIds)
        if (dropped.isNotEmpty()) prefs.updatePending { list -> list.filter { it.id !in dropped } }
        val ring = mutableListOf<QueueItem>()
        var allHandled = true
        for ((item, step) in plan) {
            when (step) {
                Step.SILENT -> prefs.markSeen(item.id)
                Step.RING, Step.CANCEL_UNPRINTED -> {
                    val saved = savedCancels.firstOrNull { it.item.id == item.id }
                    if (saved == null) prefs.markSeen(item.id)
                    else if (prefs.finishCancelClaim(saved, print = false, review = false, now = System.currentTimeMillis()) == CancelClaimResolution.RETRY) {
                        allHandled = false
                        continue
                    }
                    ring += item
                }
                Step.RECOVER -> { toPrinter(item); ring += item }
                Step.CLAIM -> {
                    if (item.kind == "cancel") {
                        when (claimCancellation(api, context, item)) {
                            CancelClaimResolution.ANNOUNCE -> ring += item
                            CancelClaimResolution.RETRY -> allHandled = false
                            CancelClaimResolution.HANDLED -> Unit
                        }
                        continue
                    }
                    val claim = try {
                        api.claim(item, deviceId, requestedKitchen)
                    } catch (e: FoodHubApi.ApiError) {
                        // 404 / 400: not for this tablet. Otherwise (no answer, 5xx): asked again next poll — and if the
                        // claim did go through, the queue then says printed and the ticket is printed (RECOVER).
                        if (e.status == 404 || e.status == 400) prefs.markSeen(item.id) else allHandled = false
                        continue
                    }
                    when {
                        claim.claimed -> { toPrinter(item); ring += item }
                        QueueLogic.shouldRefreshOrderClaim(item, claim.reason) -> allHandled = false
                        else -> prefs.markSeen(item.id)
                    }
                }
            }
        }
        prefs.since = QueueLogic.nextSince(prefs.since, queue.serverTime, allHandled)
        if (firstRun && allHandled) prefs.firstRun = false
        if (ring.isNotEmpty()) announce(ring)
        setStatus(getString(R.string.status_ok, LocalTime.now().format(DateTimeFormatter.ofPattern("HH:mm:ss")), queue.location ?: "?", ring.size))
    }

    private fun currentCancelContext(scope: CancelClaimScope): Boolean {
        val context = cancelContext ?: return false
        return context.scope == scope && scope.origin == prefs.origin() && scope.deviceId == prefs.deviceId && context.requestedKitchen == prefs.location
    }

    private fun claimCancellation(api: FoodHubApi, context: CancelContext?, item: QueueItem): CancelClaimResolution {
        val scope = context?.scope
        if (scope == null || !currentCancelContext(scope)) return CancelClaimResolution.RETRY
        if (!QueueLogic.shouldPrint(prefs.autoPrint, prefs.printerType) && prefs.cancelAttempts.none { it.scope == scope && it.item.id == item.id }) {
            return CancelClaimResolution.RETRY
        }
        val attempt = prefs.stageCancelClaim(scope, item, System.currentTimeMillis()) ?: run {
            prefs.requestCancelReview(CancelClaimReview(scope, item.id, item.number))
            return CancelClaimResolution.RETRY
        }
        val result = try {
            api.claim(attempt.item, scope.deviceId, scope.location, attempt.token)
        } catch (error: FoodHubApi.ApiError) {
            if (!currentCancelContext(scope) || error.status !in listOf(400, 403, 404)) return CancelClaimResolution.RETRY
            return prefs.finishCancelClaim(attempt, print = false, review = true, now = System.currentTimeMillis())
        }
        if (!currentCancelContext(scope) || result.reason == "conflict") return CancelClaimResolution.RETRY
        val print = result.claimed && QueueLogic.shouldPrint(prefs.autoPrint, prefs.printerType)
        return prefs.finishCancelClaim(attempt, print, review = !print, now = System.currentTimeMillis())
    }

    /** The WebView's cookies for Food Hub (read on the main thread, where CookieManager lives). */
    private fun cookieFor(origin: String): String? {
        var value: String? = null
        val latch = CountDownLatch(1)
        main.post {
            value = try { CookieManager.getInstance().getCookie(origin) } catch (e: Throwable) { null }
            latch.countDown()
        }
        latch.await(3, TimeUnit.SECONDS)
        return value
    }

    // ------------------------------------------------------------------ printing

    /**
     * A ticket this tablet claimed: written down (waiting list + seen, on disk) BEFORE it goes to the printer, so a
     * printer error or the app being killed in between never loses it, and it is never claimed or recovered twice.
     */
    private fun toPrinter(item: QueueItem) {
        prefs.updatePending { list -> if (list.any { it.id == item.id }) list else list + PendingTicket(item.id, item.number, item.ticket, System.currentTimeMillis(), 0) }
        prefs.markSeen(item.id)
        drainPending()
    }

    /**
     * Prints the waiting tickets, oldest first, one at a time on the printer thread. A ticket leaves the list only once
     * printed; the first failure stops the run (printer still down: next poll). One run at a time.
     */
    private fun drainPending() {
        if (nextPending() == null || !draining.compareAndSet(false, true)) return
        EscPosPrinter.onPrinterThread(this) { app ->
            var failed = false
            try {
                while (true) {
                    val p = nextPending() ?: break
                    if (System.currentTimeMillis() - p.since > QueueLogic.PAPER_MAX_MS) {
                        if (p.cancelScope == null) {
                            prefs.updatePending { list -> list.filter { it.id != p.id } }
                            notifyPrinter(getString(R.string.printer_gave_up, p.number))
                        } else if (!prefs.expirePendingCancellation(p)) {
                            failed = true
                            break
                        }
                        continue
                    }
                    val out = EscPosPrinter.printNow(app, p.ticket)
                    if (out is EscPosPrinter.Outcome.Failed) {
                        prefs.updatePending { list -> list.map { if (it.id == p.id) it.copy(attempts = it.attempts + 1) else it } }
                        printerProblem(out.message)
                        failed = true
                        break
                    }
                    prefs.updatePending { list -> list.filter { it.id != p.id } }
                }
                if (prefs.pending.isEmpty()) runCatching { NotificationManagerCompat.from(app).cancel(ID_PRINTER) }
            } finally {
                draining.set(false)
            }
            // A ticket added between the last check and the end of this run: print it now, not in 15 s.
            if (!failed && nextPending() != null) drainPending()
        }
    }

    private fun nextPending(): PendingTicket? = prefs.pending.firstOrNull { ticket ->
        val scope = ticket.cancelScope
        !ticket.isCancellation || scope != null && (System.currentTimeMillis() - ticket.since > QueueLogic.PAPER_MAX_MS ||
            currentCancelContext(scope) && QueueLogic.shouldPrint(prefs.autoPrint, prefs.printerType))
    }

    private fun printerProblem(message: String) {
        notifyPrinter(getString(R.string.printer_failed_text, prefs.pending.size, message))
    }

    // ------------------------------------------------------------------ alarm and notifications

    private fun announce(items: List<QueueItem>) {
        if (prefs.sound) Alarm.start(this, prefs.maxVolume)
        val cancel = items.firstOrNull { it.kind == "cancel" }
        val text = when {
            cancel != null -> getString(R.string.cancelled_order, cancel.number)
            items.size == 1 -> getString(R.string.new_order_one, listOfNotNull(items[0].number, items[0].brandName).joinToString(" · "))
            else -> getString(R.string.new_orders_many, items.size)
        }
        val open = PendingIntent.getActivity(this, 1, Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val stop = PendingIntent.getService(this, 2, Intent(this, OrderWatchService::class.java).setAction(ACTION_STOP_ALARM), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val n = NotificationCompat.Builder(this, CH_ORDERS)
            .setSmallIcon(R.drawable.ic_stat_bell)
            .setContentTitle(getString(R.string.app_name))
            .setContentText(text)
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setCategory(NotificationCompat.CATEGORY_ALARM)
            .setContentIntent(open)
            // Screen off or locked: Android opens the kitchen screen (MainActivity shows over the lock screen).
            .setFullScreenIntent(open, true)
            .addAction(0, getString(R.string.stop_alarm), stop)
            .setDeleteIntent(stop)
            .setAutoCancel(true)
            .build()
        notify(ID_ORDER, n)
    }

    private fun notifyPrinter(text: String) {
        val open = PendingIntent.getActivity(this, 3, Intent(this, SettingsActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        notify(ID_PRINTER, NotificationCompat.Builder(this, CH_PRINTER)
            .setSmallIcon(R.drawable.ic_stat_bell)
            .setContentTitle(getString(R.string.printer_failed_title))
            .setContentText(text)
            .setStyle(NotificationCompat.BigTextStyle().bigText(text))
            .setContentIntent(open)
            .setOnlyAlertOnce(true)
            .build())
    }

    @SuppressLint("MissingPermission")
    private fun showCancelReview() {
        val scope = cancelContext?.scope?.takeIf { currentCancelContext(it) }
        val reviews = prefs.cancelReviews(scope)
        if (!prefs.cancelReviewPending && reviews.none { !it.shown }) return
        val text = getString(R.string.cancel_claim_review)
        val manager = NotificationManagerCompat.from(this)
        if (!manager.areNotificationsEnabled() || getSystemService(NotificationManager::class.java)?.getNotificationChannel(CH_PRINTER)?.importance == NotificationManager.IMPORTANCE_NONE) {
            setStatus(text)
            return
        }
        val open = PendingIntent.getActivity(this, 4, Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val base = NotificationCompat.Builder(this, CH_PRINTER).setSmallIcon(R.drawable.ic_stat_bell)
            .setContentTitle(getString(R.string.cancel_claim_review_title)).setContentText(text).setContentIntent(open).setOnlyAlertOnce(true).setAutoCancel(true)
        val publicNotice = base.build()
        val references = reviews.joinToString("\n") { "${it.number.take(60)} · ${it.scope.location.take(60)}" }
        val privateNotice = base.setVisibility(NotificationCompat.VISIBILITY_SECRET).setPublicVersion(publicNotice)
            .setStyle(NotificationCompat.BigTextStyle().bigText(listOf(text, references).filter { it.isNotBlank() }.joinToString("\n"))).build()
        if (runCatching { manager.notify(ID_CANCELLATION_REVIEW, privateNotice) }.isSuccess) prefs.markCancelReviewShown(reviews)
        else setStatus(text)
    }

    private fun setStatus(text: String) {
        status = text
        notify(ID_WATCH, watchNotification(text))
    }

    private fun watchNotification(text: String): Notification {
        val open = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        return NotificationCompat.Builder(this, CH_WATCH)
            .setSmallIcon(R.drawable.ic_stat_bell)
            .setContentTitle(getString(R.string.watch_title))
            .setContentText(text)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setSilent(true)
            .setContentIntent(open)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .build()
    }

    @SuppressLint("MissingPermission")
    private fun notify(id: Int, n: Notification) {
        // Without the notification permission (Android 13+) the alarm still rings; only the notification is hidden.
        try { NotificationManagerCompat.from(this).notify(id, n) } catch (e: SecurityException) { /* permission refused */ }
    }

    private fun createChannels() {
        val nm = getSystemService(NotificationManager::class.java) ?: return
        nm.createNotificationChannel(NotificationChannel(CH_WATCH, getString(R.string.channel_watch), NotificationManager.IMPORTANCE_LOW))
        nm.createNotificationChannel(NotificationChannel(CH_ORDERS, getString(R.string.channel_orders), NotificationManager.IMPORTANCE_HIGH).apply {
            setSound(null, null) // the app plays its own alarm (Alarm), louder and looping
            enableVibration(false)
            lockscreenVisibility = Notification.VISIBILITY_PUBLIC
        })
        nm.createNotificationChannel(NotificationChannel(CH_PRINTER, getString(R.string.channel_printer), NotificationManager.IMPORTANCE_DEFAULT))
    }

    @Suppress("DEPRECATION")
    private fun acquireLocks() {
        // The tablet stays plugged in: keep the CPU and Wi-Fi awake so orders arrive with the screen off.
        runCatching {
            wakeLock = (getSystemService(Context.POWER_SERVICE) as PowerManager).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "foodhub:watch").apply { setReferenceCounted(false); acquire() }
        }
        runCatching {
            wifiLock = (applicationContext.getSystemService(Context.WIFI_SERVICE) as WifiManager).createWifiLock(WifiManager.WIFI_MODE_FULL_HIGH_PERF, "foodhub:watch").apply { setReferenceCounted(false); acquire() }
        }
    }
}
