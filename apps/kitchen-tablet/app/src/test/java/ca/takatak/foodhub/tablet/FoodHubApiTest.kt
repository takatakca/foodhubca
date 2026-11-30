package ca.takatak.foodhub.tablet

import com.sun.net.httpserver.HttpExchange
import com.sun.net.httpserver.HttpServer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test
import java.net.InetSocketAddress
import java.util.concurrent.ConcurrentLinkedQueue
import java.util.concurrent.CountDownLatch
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
        val release = CountDownLatch(1)
        withClient({ exchange ->
            exchange.requestBody.use { it.readBytes() }
            release.await(20, TimeUnit.SECONDS)
        }) { client ->
            try {
                assertEquals(0, assertThrows(FoodHubApi.ApiError::class.java) { claim(client) }.status)
            } finally {
                release.countDown()
            }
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
        val remaining = ConcurrentLinkedQueue(replies.toList())
        withClient({ exchange ->
            exchange.requestBody.use { it.readBytes() }
            val (status, body) = remaining.poll() ?: (500 to "")
            val bytes = body.toByteArray(Charsets.UTF_8)
            exchange.sendResponseHeaders(status, if (bytes.isEmpty()) -1 else bytes.size.toLong())
            if (bytes.isNotEmpty()) exchange.responseBody.write(bytes)
        }, test)
        assertEquals(0, remaining.size)
    }

    private fun withClient(respond: (HttpExchange) -> Unit, test: (FoodHubApi) -> Unit) {
        val server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
        server.createContext("/api/foodhub/kitchen/print-queue") { exchange ->
            try {
                respond(exchange)
            } finally {
                exchange.close()
            }
        }
        server.start()
        try {
            test(FoodHubApi("http://127.0.0.1:${server.address.port}", { null }, "FoodHubTablet/JVM test"))
        } finally {
            server.stop(0)
        }
    }
}
