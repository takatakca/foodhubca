package ca.takatak.foodhub.tablet

import android.app.Activity
import android.app.Instrumentation
import android.content.Intent
import android.os.Bundle
import android.os.SystemClock
import android.view.View
import android.view.ViewGroup
import android.webkit.WebView
import android.widget.EditText
import android.widget.TextView

/** Installed only with the temporary debug package. All interactions use the app's real UI and WebView. */
class FixtureInstrumentation : Instrumentation() {
    private lateinit var probe: String

    override fun onCreate(arguments: Bundle?) {
        super.onCreate(arguments)
        probe = requireNotNull(arguments?.getString("probe"))
        start()
    }

    override fun onStart() {
        try {
            check(targetContext.packageName == "ca.takatak.foodhub.tablet.httpfixture")
            val app = startActivitySync(
                Intent(targetContext, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            )
            val root = app.findViewById<View>(android.R.id.content)
            val overlay = find(root) { it is TextView && it.isShown && "HTTP 503" in it.text }
            when (probe) {
                "double-tap" -> {
                    runOnMainSync {
                        check(overlay.performClick())
                        overlay.performClick()
                    }
                    waitForTitle(root, "Synthetic kitchen ready")
                }
                "new-page" -> {
                    val web = find(root) { it is WebView } as WebView
                    runOnMainSync { web.loadUrl("https://10.0.2.2:18443/kitchen/new") }
                    waitForTitle(root, "Synthetic replacement ready")
                }
                "settings", "settings-resume" -> {
                    val settings = addMonitor(SettingsActivity::class.java.name, null, false)
                    val gear = find(root) { it.contentDescription == app.getString(R.string.settings_title) }
                    runOnMainSync { check(gear.performClick()) }
                    val paused = requireNotNull(waitForMonitorWithTimeout(settings, 5000))
                    SystemClock.sleep(12500)
                    runOnMainSync {
                        val url = paused.findViewById<EditText>(R.id.url)
                        check(url.text.toString() == "https://10.0.2.2:18443/kitchen")
                        if (probe == "settings") url.setText("https://10.0.2.2:18443/kitchen/new")
                        check(paused.findViewById<View>(R.id.back).performClick())
                    }
                    waitForTitle(root, if (probe == "settings") "Synthetic replacement ready" else "Synthetic kitchen ready")
                }
                else -> error("Unknown probe")
            }
            SystemClock.sleep(11000)
            finish(Activity.RESULT_OK, Bundle().apply { putString("stream", "fixture-pass:$probe\n") })
        } catch (error: Throwable) {
            finish(Activity.RESULT_CANCELED, Bundle().apply { putString("stream", "\n${error.stackTraceToString()}\n") })
        }
    }

    private fun waitForTitle(root: View, title: String) {
        find(root) { it is WebView && it.title == title }
    }

    private fun find(root: View, predicate: (View) -> Boolean): View {
        val deadline = SystemClock.uptimeMillis() + 25000
        do {
            var found: View? = null
            runOnMainSync { found = descendants(root).firstOrNull(predicate) }
            if (found != null) return requireNotNull(found)
            SystemClock.sleep(200)
        } while (SystemClock.uptimeMillis() < deadline)
        error("Fixture view was not present")
    }

    private fun descendants(view: View): Sequence<View> = sequence {
        yield(view)
        if (view is ViewGroup) {
            for (index in 0 until view.childCount) yieldAll(descendants(view.getChildAt(index)))
        }
    }
}
