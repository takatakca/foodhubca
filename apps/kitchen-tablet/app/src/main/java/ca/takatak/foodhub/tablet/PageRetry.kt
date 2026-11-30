package ca.takatak.foodhub.tablet

internal sealed interface PageRetry {
    data object Transport : PageRetry

    class HttpGet(val url: String, val kitchenUrl: String, startedMainFrameUrl: String?) : PageRetry {
        // WebView can report HTTP error headers before it posts onPageStarted for the failed document.
        private var awaitingStart = startedMainFrameUrl != url

        fun keepsRetryThroughStart(startedUrl: String?): Boolean {
            if (!awaitingStart || startedUrl != url) return false
            awaitingStart = false
            return true
        }
    }
}
