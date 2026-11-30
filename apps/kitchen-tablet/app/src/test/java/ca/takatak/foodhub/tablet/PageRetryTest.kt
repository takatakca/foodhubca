package ca.takatak.foodhub.tablet

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PageRetryTest {
    private val kitchen = "https://example.test/kitchen"
    private val replacement = "https://example.test/kitchen/replacement"

    @Test
    fun `HTTP 503 before its page start preserves the retry once`() {
        val retry = PageRetry.HttpGet(kitchen, kitchen, startedMainFrameUrl = null)

        assertTrue(retry.keepsRetryThroughStart(kitchen))
        assertFalse(retry.keepsRetryThroughStart(kitchen))
    }

    @Test
    fun `HTTP error after its page start does not preserve any later start`() {
        val retry = PageRetry.HttpGet(kitchen, kitchen, startedMainFrameUrl = kitchen)

        assertFalse(retry.keepsRetryThroughStart(kitchen))
    }

    @Test
    fun `the pending retry does not survive a different or unknown navigation`() {
        assertFalse(PageRetry.HttpGet(kitchen, kitchen, null).keepsRetryThroughStart(replacement))
        assertFalse(PageRetry.HttpGet(kitchen, kitchen, null).keepsRetryThroughStart(null))
    }
}
