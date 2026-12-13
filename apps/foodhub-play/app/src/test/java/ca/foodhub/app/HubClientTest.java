package ca.foodhub.app;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;

import java.time.Instant;
import java.util.Collections;
import java.util.List;
import java.util.Set;

import static org.junit.Assert.*;

public class HubClientTest {
    private JSONObject row(String id, String state) throws Exception {
        return new JSONObject().put("id", id).put("locationCode", "A").put("status", state)
                .put("displayId", "#42").put("number", "17")
                .put("lines", new JSONArray().put(new JSONObject().put("quantity", 2).put("name", "Tea")));
    }
    private JSONObject data(JSONObject... orders) throws Exception {
        JSONArray rows = new JSONArray();
        for (JSONObject order : orders) rows.put(order);
        return new JSONObject().put("orders", rows);
    }
    private List<HubClient.Ticket> parse(HubClient.Lane lane, JSONObject response, Set<String> locations) throws Exception {
        HubClient.Board board = new HubClient.Board();
        HubClient.append(board, lane, response, locations, new java.util.HashMap<>());
        return board.tickets;
    }
    @Test public void oneInvalidRowDoesNotHideOtherTickets() throws Exception {
        HubClient.Board board = new HubClient.Board();
        HubClient.append(board, HubClient.Lane.PLATFORM, data(new JSONObject(), row("a","new")),
                Collections.emptySet(), new java.util.HashMap<>());
        assertEquals(1, board.tickets.size());
        assertFalse(board.complete());
    }
    @Test public void alertOnlyForUnseenActiveWork() throws Exception {
        Instant now = Instant.parse("2026-11-01T15:00:00Z");
        JSONObject active = row("a","accepted").put("createdAt",now.minusSeconds(300).toString());
        assertTrue(new HubClient.Ticket(HubClient.Lane.PLATFORM, active).needsAlert(now));
        assertFalse(new HubClient.Ticket(HubClient.Lane.PLATFORM, active).needsAlert(now.plusSeconds(10800)));
        active.put("timeline", new JSONObject().put("seenAt",now.toString()));
        assertFalse(new HubClient.Ticket(HubClient.Lane.PLATFORM, active).needsAlert(now));
        assertTrue(new HubClient.Ticket(HubClient.Lane.DIRECT, row("a","in_kitchen")).needsAlert(now));
        assertFalse(new HubClient.Ticket(HubClient.Lane.DIRECT, row("r","ready")).needsAlert(now));
    }
    @Test public void staffScopeAndOpenOnly() throws Exception {
        JSONObject r = data(row("1","new"), row("2","accepted"), row("3","ready"), row("4","dispatched"),
                row("5","completed"), row("6","cancelled"), row("7","new").put("cloverOperatorTest", true),
                row("8","new").put("locationCode", "B"), row("1","new"), row("9","failed"));
        List<HubClient.Ticket> all = parse(HubClient.Lane.PLATFORM, r, Collections.emptySet());
        assertEquals(5, all.size());
        assertEquals("42", all.get(0).number);
        assertEquals("2 × Tea", all.get(0).items.get(0));
        assertEquals(4, parse(HubClient.Lane.PLATFORM, r, Collections.singleton("A")).size());
        assertTrue(parse(HubClient.Lane.PLATFORM, r, Collections.singleton("C")).isEmpty());
    }
    @Test public void websiteAndDirectHaveIndependentOpenStates() throws Exception {
        JSONObject response = data(row("a","in_kitchen"),row("b","new"),row("c","ready"),row("d","completed"));
        for (HubClient.Lane lane : new HubClient.Lane[]{HubClient.Lane.WEBSITE, HubClient.Lane.DIRECT}) {
            List<HubClient.Ticket> active = parse(lane, response, Collections.emptySet());
            assertEquals(3, active.size());
            assertEquals("17", active.get(0).number);
        }
    }
    @Test public void upcomingOrdersDoNotRingUntilDue() throws Exception {
        JSONObject timing = new JSONObject().put("fireAt", "2026-11-01T15:00:00Z");
        HubClient.Ticket t = new HubClient.Ticket(HubClient.Lane.PLATFORM, row("a","new").put("timeline", timing));
        assertTrue(t.future(Instant.parse("2026-11-01T14:59:59Z")));
        assertFalse(t.future(Instant.parse("2026-11-01T15:00:00Z")));
    }
    @Test public void badResponseIsNotAnEmptyList() {
        assertThrows(org.json.JSONException.class, () -> parse(HubClient.Lane.PLATFORM, new JSONObject(), Collections.emptySet()));
    }
    @Test public void noUnauthenticatedOrderRequest() {
        assertEquals(401, assertThrows(HubClient.Problem.class, new HubClient()::read).status);
        assertEquals(400, assertThrows(HubClient.Problem.class, () -> new HubClient().signIn("", "")).status);
    }
    @Test public void onlyUsernamesAreAcceptedBeforeConnecting() {
        assertTrue(HubClient.validUsername(" kitchen-staff "));
        assertFalse(HubClient.validUsername("staff@example.invalid"));
        assertFalse(HubClient.validUsername(String.join("", Collections.nCopies(41, "x"))));
        assertFalse(HubClient.validUsername("   "));
    }
    @Test public void uncertainIntakeNeverConfirmsAnEmptyKitchen() {
        HubClient.Board b = new HubClient.Board();
        assertTrue(b.canConfirmEmpty());
        b.relayStatusUnknown = true;
        assertFalse(b.canConfirmEmpty());
        b.relayStatusUnknown = false;
        b.relayFailures = 6;
        assertFalse(b.canConfirmEmpty());
        b.relayFailures = 0;
        b.unavailable.add(HubClient.Lane.WEBSITE);
        assertFalse(b.canConfirmEmpty());
    }
    @Test public void arbitraryServersCannotReceiveLogin() {
        assertThrows(IllegalArgumentException.class, () -> new HubClient("https://example.invalid"));
    }
}
