package ca.foodhub.app;

import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.drawable.Drawable;
import android.os.Looper;
import android.view.View;
import android.view.ViewGroup;
import android.widget.EditText;
import android.widget.TextView;

import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.Robolectric;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.annotation.Config;
import org.robolectric.annotation.GraphicsMode;
import org.robolectric.annotation.LooperMode;

import java.io.File;
import java.io.FileOutputStream;
import java.time.Duration;
import java.util.concurrent.TimeUnit;
import java.util.function.BooleanSupplier;

import static org.junit.Assert.*;
import static org.junit.Assume.assumeTrue;
import static org.robolectric.Shadows.shadowOf;

@RunWith(RobolectricTestRunner.class)
@Config(sdk = 35, qualifiers = "fr-rCA-w410dp-h840dp-xhdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@LooperMode(LooperMode.Mode.PAUSED)
public class NativeFlowTest {
    public static class LocalActivity extends MainActivity {
        @Override HubClient makeClient() {
            String origin = System.getenv("FH_FIXTURE_URL");
            assertTrue(origin != null && origin.matches("http://127[.]0[.]0[.]1:[0-9]+"));
            return new HubClient(origin);
        }
    }
    private static void fixture(String state) throws Exception {
        Process p = new ProcessBuilder("node", System.getenv("FH_FIXTURE_CONTROL"), state)
                .redirectErrorStream(true).start();
        assertTrue(p.waitFor(4, TimeUnit.SECONDS));
        assertEquals(0, p.exitValue());
    }
    private static void waitFor(BooleanSupplier condition, String label) throws Exception {
        for (int n = 0; n < 400; n++) {
            shadowOf(Looper.getMainLooper()).idle();
            if (condition.getAsBoolean()) return;
            Thread.sleep(25);
        }
        fail(label);
    }
    private static boolean contains(View v, String value) {
        if (v instanceof TextView && ((TextView)v).getText().toString().contains(value)) return true;
        if (v instanceof ViewGroup) for (int i=0; i<((ViewGroup)v).getChildCount(); i++)
            if (contains(((ViewGroup)v).getChildAt(i), value)) return true;
        return false;
    }
    private static void save(Bitmap bitmap, String file) throws Exception {
        File dir = new File("build/evidence");
        assertTrue(dir.isDirectory() || dir.mkdirs());
        try (FileOutputStream out = new FileOutputStream(new File(dir, file + ".png"))) {
            assertTrue(bitmap.compress(Bitmap.CompressFormat.PNG,100,out));
        }
        bitmap.recycle();
    }
    private static void snapshot(MainActivity a, String file) throws Exception {
        // This renderer only runs in the synthetic activity. Never capture an entered username or password.
        assertTrue(a instanceof LocalActivity);
        for (int id : new int[] { R.id.username, R.id.password }) {
            EditText input = a.findViewById(id);
            if (input != null) assertEquals(0,input.length());
        }
        View content = ((ViewGroup)a.findViewById(android.R.id.content)).getChildAt(0);
        int width = a.getResources().getDisplayMetrics().widthPixels;
        int height = a.getResources().getDisplayMetrics().heightPixels;
        content.measure(View.MeasureSpec.makeMeasureSpec(width,View.MeasureSpec.EXACTLY),
                View.MeasureSpec.makeMeasureSpec(height,View.MeasureSpec.EXACTLY));
        content.layout(0,0,width,height);
        Bitmap bitmap = Bitmap.createBitmap(width,height,Bitmap.Config.ARGB_8888);
        content.draw(new Canvas(bitmap));
        save(bitmap,file);
    }
    @Test public void genericLoginAndLauncher() throws Exception {
        try (var controller = Robolectric.buildActivity(LocalActivity.class).setup()) {
            MainActivity a = controller.get();
            assertNotNull(a.findViewById(R.id.username));
            assertNotNull(a.findViewById(R.id.password));
            snapshot(a,"01-login");
            Drawable launcher = a.getDrawable(R.mipmap.ic_launcher);
            assertNotNull(launcher);
            Bitmap bitmap = Bitmap.createBitmap(512,512, Bitmap.Config.ARGB_8888);
            launcher.setBounds(0,0,512,512);
            launcher.draw(new Canvas(bitmap));
            assertNotEquals(0,bitmap.getPixel(256,256));
            save(bitmap,"icon");
            a.findViewById(R.id.submit).performClick();
            assertEquals(View.VISIBLE,a.findViewById(R.id.message).getVisibility());
            assertNull(a.findViewById(R.id.board));
            ((EditText)a.findViewById(R.id.username)).setText("staff@example.invalid");
            ((EditText)a.findViewById(R.id.password)).setText(java.util.UUID.randomUUID().toString());
            a.findViewById(R.id.submit).performClick();
            assertEquals(a.getString(R.string.username_only), ((TextView)a.findViewById(R.id.message)).getText());
            assertTrue(a.findViewById(R.id.submit).isEnabled());
            assertEquals(0, ((EditText)a.findViewById(R.id.password)).length());
            assertNull(a.findViewById(R.id.board));
        }
    }
    private static void signIn(MainActivity a) throws Exception {
        ((EditText)a.findViewById(R.id.username)).setText(System.getenv("FH_FIXTURE_USERNAME"));
        ((EditText)a.findViewById(R.id.password)).setText(System.getenv("FH_FIXTURE_PASSWORD"));
        a.findViewById(R.id.submit).performClick();
        assertEquals(0, ((EditText)a.findViewById(R.id.password)).length());
        waitFor(() -> a.findViewById(R.id.board) != null, "Staff login did not reach the board");
    }

    @Test @Config(qualifiers = "en-rCA-w1180dp-h760dp-land-mdpi")
    public void tabletReceivesAllThreeFeedsAndClearsExpiredSession() throws Exception {
        assumeTrue(System.getenv("FH_FIXTURE_CONTROL") != null);
        fixture("empty"); fixture("seed"); fixture("direct");
        try (var controller = Robolectric.buildActivity(LocalActivity.class).setup()) {
            MainActivity a = controller.get();
            signIn(a);
            View board = a.findViewById(R.id.board);
            waitFor(() -> contains(board,"#731") && contains(board,"#732") && contains(board,"#733"),
                    "Expected one tile from each kitchen source");
            assertTrue(contains(board, "Salad"));
            assertTrue(contains(board, "Soup"));
            snapshot(a, "06-tablet");
            controller.pause().stop();
            fixture("relay-down");
            controller.restart().start().resume().visible();
            waitFor(() -> contains(board,a.getString(R.string.relay_down,1)), "Relay warning absent after resume");
            assertTrue(contains(board, "#731"));
            snapshot(a, "07-relay");
            fixture("empty"); fixture("relay-down");
            a.findViewById(R.id.refresh).performClick();
            waitFor(() -> contains(board,a.getString(R.string.check_failed)), "Missing intake warning");
            assertFalse(contains(board,a.getString(R.string.none)));
            assertFalse(contains(board,"#731"));
            snapshot(a, "08-relay-empty");
            fixture("expired");
            a.findViewById(R.id.refresh).performClick();
            waitFor(() -> a.findViewById(R.id.username) != null, "Expired session did not close board");
            assertNull(a.findViewById(R.id.board));
            assertEquals(0, ((EditText)a.findViewById(R.id.password)).length());
        } finally { fixture("empty"); }
    }

    @Test public void localApiSignInPollAndLogout() throws Exception {
        assumeTrue(System.getenv("FH_FIXTURE_CONTROL") != null);
        fixture("online"); fixture("empty");
        try (var controller = Robolectric.buildActivity(LocalActivity.class).setup()) {
            MainActivity a = controller.get();
            signIn(a);
            View board = a.findViewById(R.id.board);
            waitFor(() -> contains(board,a.getString(R.string.none)), "Expected an initially empty board");
            snapshot(a,"02-empty");
            fixture("seed");
            shadowOf(Looper.getMainLooper()).idleFor(Duration.ofSeconds(15));
            waitFor(() -> contains(board,"#731"), "No new tile after automatic refresh");
            assertTrue(contains(board,"2 × Sandwich"));
            assertTrue(contains(board,a.getString(R.string.status_new)));
            snapshot(a,"03-order");
            fixture("ready");
            a.findViewById(R.id.refresh).performClick();
            waitFor(() -> contains(board,a.getString(R.string.status_ready)), "Missing updated status");
            snapshot(a,"04-ready");
            fixture("offline");
            a.findViewById(R.id.refresh).performClick();
            waitFor(() -> contains(board,a.getString(R.string.check_failed)), "An outage must be visible");
            assertFalse(contains(board,a.getString(R.string.none)));
            snapshot(a,"05-outage");
            fixture("online"); fixture("completed");
            a.findViewById(R.id.refresh).performClick();
            waitFor(() -> contains(board,a.getString(R.string.none)), "Completed order still visible");
            assertFalse(contains(board,"#731"));
            a.findViewById(R.id.logout).performClick();
            assertNull(a.findViewById(R.id.board));
            assertNotNull(a.findViewById(R.id.username));
        } finally { fixture("online"); fixture("empty"); }
    }
}
