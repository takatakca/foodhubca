package ca.takatak.foodhub.tablet

import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.SocketPolicy
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import org.json.JSONObject
import java.net.InetAddress
import java.util.concurrent.TimeUnit

class FoodHubApiTest {
    private val item = QueueItem("platform:fixture:order", "fixture", "platform", "order", "#fixture", null, false, "Test ticket")
    private val since = "2026-11-30T12:00:00Z"
    private val serverTime = "2026-11-30T12:03:00Z"

    @Test
    fun unreadableSuccessIsRetryableInsteadOfRefused() {
        val unreadable = listOf(
            "", "{", "[]", "{}", """{"ok":true,"id":"${item.id}"}""",
            """{"ok":true,"id":"${item.id}","claimed":null}""",
            """{"ok":true,"id":"${item.id}","claimed":"false"}""",
            """{"ok":true,"id":"${item.id}","claimed":"true"}""",
            """{"ok":true,"id":"${item.id}","claimed":1}""",
            """{"id":"${item.id}","claimed":true}""",
            """{"ok":false,"id":"${item.id}","claimed":false}""",
            """{"ok":"true","id":"${item.id}","claimed":true}""",
            """{"ok":true,"id":"${item.id}","claimed":false}""",
            """{"ok":true,"id":"${item.id}","claimed":false,"reason":null}""",
            """{"ok":true,"id":"${item.id}","claimed":false,"reason":1}""",
            """{"ok":true,"id":"${item.id}","claimed":false,"reason":"  "}""",
        )
        withReplies(*unreadable.map { 200 to it }.toTypedArray()) { client ->
            for (body in unreadable) {
                val error = assertThrows("HTTP 200 body <$body>", FoodHubApi.ApiError::class.java) { claim(client) }
                assertEquals(0, error.status)
            }
        }
    }

    @Test
    fun actualBooleansPreserveSuccessAndDefinitiveRefusal() {
        withReplies(
            200 to """{"ok":true,"id":"${item.id}","claimed":true}""",
            200 to """{"ok":true,"id":"${item.id}","claimed":false,"reason":"cancelled"}""",
            200 to """{"ok":true,"id":"${item.id}","claimed":false,"reason":"future_refusal"}""",
        ) { client ->
            assertEquals(FoodHubApi.Claim(true, null), claim(client))
            val refusal = claim(client)
            assertEquals(FoodHubApi.Claim(false, "cancelled"), refusal)
            assertEquals(false, QueueLogic.shouldRefreshOrderClaim(item, refusal.reason))
            assertEquals(FoodHubApi.Claim(false, "future_refusal"), claim(client))
        }
    }

    @Test
    fun absentOrIncorrectTicketIdCannotConfirmOrRefuseThisTicket() {
        withReplies(
            200 to """{"ok":true,"claimed":true}""",
            200 to """{"ok":true,"id":"platform:another:order","claimed":true}""",
            200 to """{"ok":true,"id":"platform:fixture:cancel","claimed":false,"reason":"already_printed"}""",
        ) { client ->
            repeat(3) { assertEquals(0, assertThrows(FoodHubApi.ApiError::class.java) { claim(client) }.status) }
        }
    }

    @Test
    fun nonSuccessKeepsItsHttpStatusEvenWithAnUnreadableBody() {
        withReplies(
            400 to """{"error":"Choose a kitchen","needLocation":true}""",
            404 to """{"error":"Order not found in this kitchen."}""",
            503 to "<html>Temporarily unavailable</html>",
        ) { client ->
            val wrongKitchen = assertThrows(FoodHubApi.ApiError::class.java) { claim(client) }
            assertEquals(400, wrongKitchen.status)
            assertEquals(true, wrongKitchen.needLocation)
            assertEquals(404, assertThrows(FoodHubApi.ApiError::class.java) { claim(client) }.status)
            assertEquals(503, assertThrows(FoodHubApi.ApiError::class.java) { claim(client) }.status)
        }
    }

    @Test(timeout = 25_000)
    fun timedOutResponseStillUsesTheRetryPath() {
        withClient { server, client ->
            server.enqueue(MockResponse().setSocketPolicy(SocketPolicy.NO_RESPONSE))
            assertEquals(0, assertThrows(FoodHubApi.ApiError::class.java) { claim(client) }.status)
            assertEquals(1, server.requestCount)
        }
    }

    @Test
    fun laterQueueDecidesWhetherToRecoverOrClaimAfterAnUnreadableAcknowledgement() {
        for ((printed, step) in listOf(true to Step.RECOVER, false to Step.CLAIM)) {
            withReplies(200 to "{", 200 to queueBody(printed)) { client ->
                assertThrows(FoodHubApi.ApiError::class.java) { claim(client) }
                // The watch service leaves the item unseen and keeps its cursor for an ApiError with status 0.
                val retrySince = QueueLogic.nextSince(since, serverTime, allHandled = false)
                assertEquals(since, retrySince)
                assertEquals(step, nextStep(client, retrySince))
            }
        }
    }

    @Test
    fun priorClaimOrLegacyConflictAfterAnEarlierReadWaitsForAConfirmedQueueTicket() {
        for (reason in listOf("already_printed", "conflict")) {
            withReplies(
                200 to "{",
                200 to queueBody(printed = false),
                200 to """{"ok":true,"id":"${item.id}","claimed":false,"reason":"$reason"}""",
                200 to queueBody(printed = true),
            ) { client ->
                assertThrows(FoodHubApi.ApiError::class.java) { claim(client) }
                assertEquals(Step.CLAIM, nextStep(client, since))
                val result = claim(client)
                assertEquals(false, result.claimed)
                val refresh = QueueLogic.shouldRefreshOrderClaim(item, result.reason)
                assertEquals(true, refresh)
                assertEquals(false, QueueLogic.shouldRefreshOrderClaim(item.copy(kind = "cancel"), result.reason))
                val retrySince = QueueLogic.nextSince(since, serverTime, allHandled = !refresh)
                assertEquals(since, retrySince)
                assertEquals(Step.RECOVER, nextStep(client, retrySince))
            }
        }
    }

    @Test
    fun retryAfterLostCancelAcknowledgementUsesThePersistedTokenEvenWithAnEmptyQueue() {
        val scope = CancelClaimScope("https://local-fixture.invalid", "fixture123", "TEST_KITCHEN")
        val cancel = item.copy(id = "platform:fixture:cancel", kind = "cancel", ticket = "Cancel ticket")
        val attempt = CancelClaimAttempt.stage(emptyList(), scope, cancel, 1000L)!!
        withClient { server, client ->
            server.enqueue(MockResponse().setBody("{"))
            server.enqueue(MockResponse().setBody("""{"ok":true,"location":"TEST_KITCHEN","items":[]}"""))
            server.enqueue(MockResponse().setBody("""{"ok":true,"id":"${cancel.id}","claimed":true,"recovered":true}"""))
            assertEquals(0, assertThrows(FoodHubApi.ApiError::class.java) { client.claim(cancel, scope.deviceId, scope.location, attempt.token) }.status)
            val afterRestart = CancelClaimAttempt.fromJson(JSONObject(attempt.toJson().toString()))
            val queue = client.queue(since, scope.location, scope.deviceId, 80, "fr")
            assertTrue(queue.items.isEmpty())
            val offeredAgain = CancelClaimAttempt.restore(queue.items, listOf(afterRestart), scope, 2000L).single()
            assertEquals(FoodHubApi.Claim(true, null, recovered = true), client.claim(offeredAgain, scope.deviceId, scope.location, afterRestart.token))

            val first = checkNotNull(server.takeRequest(1, TimeUnit.SECONDS))
            val read = checkNotNull(server.takeRequest(1, TimeUnit.SECONDS))
            val retry = checkNotNull(server.takeRequest(1, TimeUnit.SECONDS))
            assertEquals("POST", first.method)
            assertEquals("GET", read.method)
            assertEquals(first.path, retry.path)
            val firstBody = JSONObject(first.body.readUtf8())
            val retryBody = JSONObject(retry.body.readUtf8())
            assertTrue(firstBody.similar(retryBody))
            assertEquals(attempt.token, retryBody.getString("attemptId"))
            assertEquals(scope.location, retryBody.getString("location"))
        }
    }

    @Test
    fun aFreshLegacyCancelCanConfirmButAnAlreadyPrintedRefusalIsNotRecovered() {
        val cancel = item.copy(id = "platform:fixture:cancel", kind = "cancel")
        val token = "d580e614-8486-4d89-8e22-152bf5ec7361"
        withReplies(
            200 to """{"ok":true,"id":"${cancel.id}","claimed":true}""",
            200 to """{"ok":true,"id":"${cancel.id}","claimed":false,"reason":"already_printed"}""",
        ) { client ->
            assertEquals(FoodHubApi.Claim(true, null), client.claim(cancel, "fixture123", "TEST_KITCHEN", token))
            val refusal = client.claim(cancel, "fixture123", "TEST_KITCHEN", token)
            assertEquals(FoodHubApi.Claim(false, "already_printed"), refusal)
            assertFalse(refusal.recovered)
        }
    }

    @Test
    fun recoveredRequiresABooleanTrueOnTheExactOptInCancellation() {
        val cancel = item.copy(id = "platform:fixture:cancel", kind = "cancel")
        val token = "d580e614-8486-4d89-8e22-152bf5ec7361"
        val invalid = listOf(
            """{"ok":true,"id":"${cancel.id}","claimed":true,"recovered":"true"}""",
            """{"ok":true,"id":"${cancel.id}","claimed":true,"recovered":false}""",
            """{"ok":true,"id":"${cancel.id}","claimed":true,"recovered":null}""",
            """{"ok":true,"id":"${item.id}","claimed":true,"recovered":true}""",
            """{"ok":true,"id":"${cancel.id}","claimed":false,"reason":"already_printed","recovered":true}""",
            """{"ok":true,"id":"${cancel.id}","claimed":true,"reason":"conflict","recovered":true}""",
        )
        withReplies(*invalid.map { 200 to it }.toTypedArray()) { client ->
            repeat(invalid.size) {
                assertEquals(0, assertThrows(FoodHubApi.ApiError::class.java) { client.claim(cancel, "fixture123", "TEST_KITCHEN", token) }.status)
            }
        }
        withReplies(200 to """{"ok":true,"id":"${cancel.id}","claimed":true,"recovered":true}""") { client ->
            assertEquals(0, assertThrows(FoodHubApi.ApiError::class.java) { client.claim(cancel, "fixture123", "TEST_KITCHEN") }.status)
        }
        withClient { server, client ->
            assertThrows(IllegalArgumentException::class.java) { client.claim(item, "fixture123", "TEST_KITCHEN", token) }
            assertEquals(0, server.requestCount)
        }
    }

    private fun queueBody(printed: Boolean) = """
        {"ok":true,"location":"TEST_KITCHEN","serverTime":"$serverTime","items":[{
          "id":"${item.id}","orderId":"${item.orderId}","printed":$printed,"ticket":"Test ticket"
        }]}
    """.trimIndent()

    private fun nextStep(client: FoodHubApi, cursor: String?) = QueueLogic.plan(
        client.queue(cursor, "TEST_KITCHEN", "fixture123", 80, "fr").items,
        seen = emptySet(), pendingIds = emptySet(), print = true, firstRun = false,
    ).single().step

    private fun claim(client: FoodHubApi) = client.claim(item, "fixture123", "TEST_KITCHEN")

    private fun withReplies(vararg replies: Pair<Int, String>, test: (FoodHubApi) -> Unit) {
        withClient { server, client ->
            for ((status, body) in replies) {
                server.enqueue(MockResponse().setResponseCode(status).setHeader("Content-Type", "application/json").setBody(body))
            }
            test(client)
            assertEquals(replies.size, server.requestCount)
        }
    }

    private fun withClient(test: (MockWebServer, FoodHubApi) -> Unit) {
        MockWebServer().use { server ->
            server.start(InetAddress.getByName("127.0.0.1"), 0)
            test(server, FoodHubApi("http://127.0.0.1:${server.port}", { null }, "FoodHubTablet/JVM test"))
        }
    }
}
