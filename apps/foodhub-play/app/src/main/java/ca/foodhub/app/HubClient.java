package ca.foodhub.app;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.concurrent.TimeUnit;
import okhttp3.Cookie;
import okhttp3.CookieJar;
import okhttp3.HttpUrl;
import okhttp3.MediaType;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.RequestBody;
import okhttp3.Response;
import java.time.Instant;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.List;
import java.util.Set;

/** A single signed-in staff member. Used only on the activity's I/O worker. */
final class HubClient {
    static final String PRODUCTION = "https://foodhub.on2go.ca";
    enum Lane {
        PLATFORM("orders?status=new,accepted,ready,dispatched&limit=400"),
        WEBSITE("website-orders"),
        DIRECT("delivery/kitchen");
        final String path;
        Lane(String path) { this.path = path; }
    }
    static final class Problem extends IOException {
        final int status;
        Problem(int status) { super("FoodHub request failed (" + status + ")"); this.status = status; }
    }
    static final class Ticket {
        final String key, number, channel, status;
        final List<String> items;
        final Instant placed, scheduled, created;
        final boolean seen;
        final Lane lane;

        Ticket(Lane lane, JSONObject row) throws JSONException {
            this.lane = lane;
            String id = row.getString("id");
            if (id.trim().isEmpty()) throw new JSONException("Missing ID");
            key = lane.name() + "/" + id;
            String code = field(row, lane == Lane.PLATFORM ? "displayId" : "number");
            if (code.isEmpty()) code = field(row, "externalOrderId");
            number = (code.isEmpty() ? id.substring(0, Math.min(id.length(), 8)) : code).replaceFirst("^#", "");
            channel = field(row, lane == Lane.PLATFORM ? "channel" : "source");
            status = row.getString("status");
            placed = instant(row, "placedAt", instant(row, "createdAt", Instant.EPOCH));
            created = instant(row, "createdAt", placed);
            JSONObject timing = row.optJSONObject("timeline");
            seen = !field(row, "seenAt").isEmpty() || (timing != null && !field(timing, "seenAt").isEmpty());
            scheduled = timing != null && field(timing, "firedAt").isEmpty()
                    ? instant(timing, "fireAt", null) : null;
            JSONArray lines = row.getJSONArray("lines");
            List<String> entries = new ArrayList<>();
            for (int i = 0; i < lines.length(); i++) {
                JSONObject line = lines.getJSONObject(i);
                entries.add(item(line));
                JSONArray modifiers = line.optJSONArray("modifiers");
                if (modifiers != null) for (int j = 0; j < modifiers.length(); j++)
                    entries.add("   +  " + item(modifiers.getJSONObject(j)));
                String notes = field(line, "notes");
                if (!notes.isEmpty()) entries.add("   •  " + notes);
            }
            items = Collections.unmodifiableList(entries);
        }
        private static String item(JSONObject entry) throws JSONException {
            return entry.get("quantity") + " × " + entry.getString("name");
        }
        private static Instant instant(JSONObject o, String key, Instant fallback) {
            try { return Instant.parse(field(o, key)); }
            catch (DateTimeParseException ignore) { return fallback; }
        }
        boolean future(Instant now) {
            return ("new".equals(status) || "accepted".equals(status)) && scheduled != null && scheduled.isAfter(now);
        }
        boolean needsAlert(Instant now) {
            if (future(now) || seen) return false;
            if ("new".equals(status) || "in_kitchen".equals(status)) return true;
            return "accepted".equals(status) && created.isAfter(now.minusSeconds(3 * 3600));
        }
    }

    static final class Board {
        final List<Ticket> tickets = new ArrayList<>();
        final Set<Lane> unavailable = new HashSet<>();
        final Map<String,Integer> kitchenByTicket = new HashMap<>();
        int relayFailures;
        boolean relayStatusUnknown;
        boolean complete() { return unavailable.isEmpty(); }
        boolean canConfirmEmpty() {
            return tickets.isEmpty() && complete() && !relayStatusUnknown && relayFailures == 0;
        }
    }

    private static String field(JSONObject obj, String key) {
        return obj.isNull(key) ? "" : obj.optString(key, "").trim();
    }
    private final String api;
    private final List<Cookie> cookies = new ArrayList<>();
    // This client has one origin, no disk cache and no connection to the system browser's session.
    private final OkHttpClient http = new OkHttpClient.Builder()
            .connectTimeout(6, TimeUnit.SECONDS).readTimeout(8, TimeUnit.SECONDS)
            .callTimeout(12, TimeUnit.SECONDS).followRedirects(false)
            .followSslRedirects(false).retryOnConnectionFailure(false)
            .cookieJar(new CookieJar() {
                @Override public void saveFromResponse(HttpUrl url, List<Cookie> incoming) {
                    for (Cookie c : incoming) {
                        if (!c.domain().equals(url.host())) continue;
                        cookies.removeIf(old -> old.name().equals(c.name()) && old.path().equals(c.path()));
                        if (c.expiresAt() > System.currentTimeMillis()) cookies.add(c);
                    }
                }
                @Override public List<Cookie> loadForRequest(HttpUrl url) {
                    List<Cookie> matching = new ArrayList<>();
                    cookies.removeIf(c -> c.expiresAt() <= System.currentTimeMillis());
                    for (Cookie c : cookies) if (c.matches(url)) matching.add(c);
                    return matching;
                }
            }).build();
    private final Set<String> locations = new HashSet<>();
    private boolean signedIn;
    private final Map<String,Integer> kitchenNumbers = new HashMap<>();

    HubClient() { this(PRODUCTION); }
    HubClient(String origin) {
        if (!PRODUCTION.equals(origin) && !origin.matches("http://127[.]0[.]0[.]1:[0-9]{1,5}"))
            throw new IllegalArgumentException("Unknown server");
        api = origin + "/api/foodhub/";
    }

    static boolean validUsername(String name) {
        String user = name.trim();
        return !user.isEmpty() && user.length() <= 40 && user.indexOf('@') < 0;
    }

    void signIn(String username, String password) throws Problem {
        clear();
        if (!validUsername(username) || password.isEmpty()) throw new Problem(400);
        try {
            JSONObject input = new JSONObject().put("username", username.trim()).put("password", password);
            JSONObject result = request("auth/login", input).getJSONObject("user");
            JSONObject account = request("auth/me", null).getJSONObject("user");
            if (!account.getString("username").equals(result.getString("username"))) throw new Problem(502);
            JSONArray allowed = account.getJSONArray("locations");
            for (int i = 0; i < allowed.length(); i++) locations.add(allowed.getString(i));
            signedIn = true;
        } catch (JSONException malformed) { clear(); throw new Problem(502); }
        catch (Problem failure) { clear(); throw failure; }
    }

    Board read() throws Problem {
        if (!signedIn) throw new Problem(401);
        Board board = new Board();
        for (Lane lane : Lane.values()) {
            try {
                String path = lane == Lane.PLATFORM ? lane.path + "&since=" + Instant.now().minusSeconds(48 * 3600) : lane.path;
                append(board, lane, request(path, null), locations, kitchenNumbers);
            } catch (Problem error) {
                if (error.status == 401) { clear(); throw error; }
                board.unavailable.add(lane);
            } catch (JSONException error) { board.unavailable.add(lane); }
        }
        // Distinguish a reachable order API from the health of the merchant screens.
        // Do not render the returned merchant names, addresses or relay links.
        try {
            JSONArray screens = request("screens", null).getJSONArray("screens");
            for (int i = 0; i < screens.length(); i++) {
                JSONObject screen = screens.getJSONObject(i);
                if (!"online".equals(screen.getString("status")) || screen.optBoolean("foregroundUncertain")
                        || screen.optBoolean("orderCountUncertain")) board.relayFailures++;
            }
        } catch (Problem failure) {
            if (failure.status == 401) { clear(); throw failure; }
            board.relayStatusUnknown = true;
        } catch (JSONException failure) { board.relayStatusUnknown = true; }
        board.tickets.sort((a, b) -> b.placed.compareTo(a.placed));
        return board;
    }

    static void append(Board board, Lane lane, JSONObject response, Set<String> locations,
                       Map<String,Integer> kitchenNumbers) throws JSONException {
        JSONArray rows = response.getJSONArray("orders");
        Set<String> seen = new HashSet<>();
        for (int i = 0; i < rows.length(); i++) {
            try {
                JSONObject row = rows.getJSONObject(i);
                // Empty means all authorized locations. The server enforces staff access on every request.
                String location = field(row, "locationCode");
                if (!locations.isEmpty() && !locations.contains(location)) continue;
                if (row.optBoolean("cloverOperatorTest", false)) continue;
                String status = row.getString("status");
                if (!("new".equals(status) || "ready".equals(status) ||
                        (lane == Lane.PLATFORM ? ("accepted".equals(status) || "dispatched".equals(status))
                                : "in_kitchen".equals(status)))) continue;
                Ticket t = new Ticket(lane, row);
                if (!seen.add(t.key)) continue;
                board.tickets.add(t);
                if (!location.isEmpty()) {
                    if (!kitchenNumbers.containsKey(location)) kitchenNumbers.put(location, kitchenNumbers.size() + 1);
                    board.kitchenByTicket.put(t.key, kitchenNumbers.get(location));
                }
            } catch (JSONException badRow) {
                // Preserve readable orders and warn that this lane could not be verified completely.
                board.unavailable.add(lane);
            }
        }
    }

    void signOut() {
        try { if (signedIn) request("auth/logout", new JSONObject()); }
        catch (Problem ignored) { /* Discard local state even during an outage. */ }
        finally { clear(); }
    }
    void clear() {
        signedIn = false;
        locations.clear();
        kitchenNumbers.clear();
        cookies.clear();
    }

    private JSONObject request(String path, JSONObject body) throws Problem {
        Request.Builder request = new Request.Builder().url(api + path)
                .header("Accept", "application/json").header("Cache-Control", "no-store");
        if (body != null) request.post(RequestBody.create(body.toString(), MediaType.get("application/json")));
        try (Response result = http.newCall(request.build()).execute()) {
            if (result.code() != 200) throw new Problem(result.code());
            if (result.body() == null) throw new Problem(502);
            try (InputStream in = result.body().byteStream(); ByteArrayOutputStream bytes = new ByteArrayOutputStream()) {
                byte[] chunk = new byte[8192];
                int count;
                while ((count = in.read(chunk)) != -1) {
                    if (bytes.size() + count > 12 * 1024 * 1024) throw new Problem(502);
                    bytes.write(chunk, 0, count);
                }
                JSONObject response = new JSONObject(bytes.toString("UTF-8"));
                if (!response.optBoolean("ok", false)) throw new Problem(502);
                return response;
            }
        } catch (Problem p) { throw p; }
        catch (IOException | JSONException e) { throw new Problem(0); }
    }
}
