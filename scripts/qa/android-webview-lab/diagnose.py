import sys
from pathlib import Path


path = Path(sys.argv[1])
source = path.read_text()
insertions = {
    "    private val retryLoad = Runnable {": 'trace("retry fired; plan=${pageRetry?.javaClass?.simpleName}; resumed=$resumed")',
    "    override fun onResume() {": 'trace("resume enter")',
    "    override fun onPause() {": 'trace("pause enter")',
    "    override fun onDestroy() {": 'trace("destroy enter")',
    "    override fun onWindowFocusChanged(hasFocus: Boolean) {": 'trace("focus=$hasFocus")',
    "    private fun loadKitchen() {": 'trace("loadKitchen; current=${labPath(prefs.kitchenUrl)}; loaded=${labPath(loadedUrl)}")',
    "            override fun onPageStarted(view: WebView, url: String?, favicon: Bitmap?) {": 'trace("started; path=${labPath(url)}; plan=${pageRetry?.javaClass?.simpleName}")',
    "            override fun doUpdateVisitedHistory(view: WebView, url: String?, isReload: Boolean) {": 'trace("history; path=${labPath(url)}; reload=$isReload")',
    "            override fun onPageFinished(view: WebView, url: String?) {": 'trace("finished; path=${labPath(url)}; failed=$mainFrameFailed; plan=${pageRetry?.javaClass?.simpleName}")',
    "            override fun onReceivedHttpError(view: WebView, request: WebResourceRequest, errorResponse: WebResourceResponse) {": 'trace("http; status=${errorResponse.statusCode}; path=${labPath(request.url.toString())}; method=${request.method}; main=${request.isForMainFrame}; trusted=${trusted(request.url.toString()) != null}; foreground=$resumed; settings=${labPath(prefs.kitchenUrl)}; loaded=${labPath(loadedUrl)}")',
    "            override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {": 'trace("transport; code=${error.errorCode}; path=${labPath(request.url.toString())}; main=${request.isForMainFrame}")',
    "    private fun clearRetryLoad() {": 'trace("clear; plan=${pageRetry?.javaClass?.simpleName}")',
    "    private fun scheduleRetryLoad() {": 'trace("schedule; plan=${pageRetry?.javaClass?.simpleName}; resumed=$resumed")',
    "    private fun showOffline(detail: String, retry: PageRetry = PageRetry.Transport) {": 'trace("overlay shown; plan=${retry.javaClass.simpleName}")',
}
for anchor, trace in insertions.items():
    assert source.count(anchor) == 1, anchor
    indent = anchor[:len(anchor) - len(anchor.lstrip())] + "    "
    source = source.replace(anchor, anchor + "\n" + indent + trace)
helper = '''
    private fun trace(message: String) {
        android.util.Log.i("FoodHubFixture", "${android.os.SystemClock.uptimeMillis()} $message")
    }

    private fun labPath(url: String?): String =
        if (url == null) "unset"
        else if (url.startsWith("https://10.0.2.2:18443/")) android.net.Uri.parse(url).path ?: "no-path"
        else "outside-fixture"

'''
anchor = "    private fun trusted(url: String?): String? {"
assert source.count(anchor) == 1
path.write_text(source.replace(anchor, helper + anchor))
