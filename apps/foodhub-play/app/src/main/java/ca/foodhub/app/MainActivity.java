package ca.foodhub.app;

import android.app.Activity;
import android.content.res.Configuration;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.media.AudioManager;
import android.media.ToneGenerator;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.text.InputType;
import android.text.TextUtils;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.InputMethodManager;
import android.widget.Button;
import android.widget.CheckBox;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import java.time.Instant;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Native order monitor. All network calls are serialized and scoped to the current login. */
public class MainActivity extends Activity {
    private static final int FULL = -1, WRAP = -2;
    private static final int BLUE = 0xff174bde, INK = 0xff102142, MUTED = 0xff50627b;
    private static final int PAPER = 0xfff0f4fa, WHITE = Color.WHITE, WARN = 0xffa93817;
    private static final int INTERVAL_MS = 15000;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final Runnable update = this::refresh;
    private final Set<String> notified = new HashSet<>();
    private HubClient client;
    private boolean visible, reading, sound = true;
    private int generation;
    private TextView message, relayNotice;
    private Button retry;
    private LinearLayout feed;
    private HubClient.Board latest;
    private FrameLayout root;

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        root = new FrameLayout(this);
        root.setBackgroundColor(PAPER);
        root.setOnApplyWindowInsetsListener((v, insets) -> {
            v.setPadding(insets.getSystemWindowInsetLeft(), insets.getSystemWindowInsetTop(),
                    insets.getSystemWindowInsetRight(), insets.getSystemWindowInsetBottom());
            return insets;
        });
        setContentView(root);
        loginView(0);
    }

    @Override protected void onStart() {
        super.onStart();
        visible = true;
        if (client != null) refresh();
    }
    @Override protected void onStop() {
        visible = false;
        main.removeCallbacks(update);
        super.onStop();
    }
    @Override protected void onDestroy() {
        generation++;
        main.removeCallbacksAndMessages(null);
        if (client != null) worker.execute(client::clear);
        worker.shutdown();
        super.onDestroy();
    }
    @Override public void onConfigurationChanged(Configuration c) {
        super.onConfigurationChanged(c);
        if (latest != null && client != null) cards(latest);
    }

    private void loginView(int error) {
        getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        root.removeAllViews();
        ScrollView scroll = new ScrollView(this);
        scroll.setFillViewport(true);
        root.addView(scroll, new FrameLayout.LayoutParams(FULL, FULL));
        LinearLayout page = box(true);
        page.setGravity(Gravity.CENTER);
        pad(page, 18, 24);
        scroll.addView(page, new ScrollView.LayoutParams(FULL, WRAP));
        int width = Math.min(dp(410), getResources().getDisplayMetrics().widthPixels - dp(36));
        LinearLayout panel = box(true);
        panel.setBackground(shape(WHITE, 24, 0xffdfe6f0));
        pad(panel, 26, 30);
        panel.setGravity(Gravity.CENTER_HORIZONTAL);
        page.addView(panel, new LinearLayout.LayoutParams(width, WRAP));
        panel.addView(logo(76));
        panel.addView(wordmark(32), margin(WRAP, WRAP, 10));
        panel.addView(label(getString(R.string.subtitle), 15, MUTED, false), margin(WRAP, WRAP, 2));
        EditText username = field(panel, R.string.user, R.id.username, false);
        EditText password = field(panel, R.string.password, R.id.password, true);
        CheckBox show = new CheckBox(this);
        show.setText(R.string.show);
        show.setTextColor(MUTED);
        show.setTextSize(14);
        show.setMinHeight(dp(48));
        show.setSaveEnabled(false);
        show.setOnCheckedChangeListener((box, checked) -> {
            int position = password.getSelectionEnd();
            password.setInputType(InputType.TYPE_CLASS_TEXT | (checked ?
                    InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD : InputType.TYPE_TEXT_VARIATION_PASSWORD));
            password.setSelection(Math.max(0, position));
            box.setText(checked ? R.string.hide : R.string.show);
        });
        panel.addView(show, margin(FULL, WRAP, 3));
        TextView notice = label("", 14, WARN, true);
        notice.setId(R.id.message);
        notice.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        notice.setVisibility(error == 0 ? View.GONE : View.VISIBLE);
        if (error != 0) notice.setText(error);
        panel.addView(notice, margin(FULL, WRAP, 2));
        Button submit = action(R.string.signin, true);
        submit.setId(R.id.submit);
        panel.addView(submit, margin(FULL, WRAP, 10));
        password.setOnEditorActionListener((v, id, event) -> {
            if (id != EditorInfo.IME_ACTION_DONE) return false;
            if (submit.isEnabled()) submit.performClick();
            return true;
        });
        submit.setOnClickListener(v -> {
            if (!submit.isEnabled()) return;
            String name = username.getText().toString().trim();
            String pass = password.getText().toString();
            if (!HubClient.validUsername(name) || pass.isEmpty()) {
                notice.setText(name.contains("@") ? R.string.username_only : R.string.missing);
                notice.setVisibility(View.VISIBLE);
                password.getText().clear();
                show.setChecked(false);
                return;
            }
            getSystemService(InputMethodManager.class).hideSoftInputFromWindow(password.getWindowToken(), 0);
            password.getText().clear();
            show.setChecked(false);
            submit.setEnabled(false);
            username.setEnabled(false);
            password.setEnabled(false);
            notice.setVisibility(View.GONE);
            submit.setText(R.string.signing_in);
            int attempt = ++generation;
            HubClient next = makeClient();
            worker.execute(() -> {
                try {
                    next.signIn(name, pass);
                    main.post(() -> {
                        if (attempt != generation) { next.clear(); return; }
                        client = next;
                        boardView();
                        refresh();
                    });
                } catch (HubClient.Problem ex) {
                    main.post(() -> {
                        if (attempt != generation) return;
                        username.setEnabled(true);
                        password.setEnabled(true);
                        submit.setEnabled(true);
                        submit.setText(R.string.signin);
                        notice.setText(ex.status == 401 ? R.string.invalid : ex.status == 429 ? R.string.busy : R.string.down);
                        notice.setVisibility(View.VISIBLE);
                    });
                }
            });
        });
    }

    HubClient makeClient() { return new HubClient(); }

    private void boardView() {
        root.removeAllViews();
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        LinearLayout page = box(true);
        page.setId(R.id.board);
        pad(page, 16, 14);
        root.addView(page, new FrameLayout.LayoutParams(FULL, FULL));
        LinearLayout header = box(false);
        header.setGravity(Gravity.CENTER_VERTICAL);
        header.addView(logo(40));
        LinearLayout.LayoutParams word = new LinearLayout.LayoutParams(0, WRAP, 1);
        word.leftMargin = dp(10);
        header.addView(wordmark(22), word);
        Button out = action(R.string.logout, false);
        out.setId(R.id.logout);
        out.setOnClickListener(v -> signOut(false));
        header.addView(out);
        page.addView(header);
        page.addView(label(getString(R.string.orders), 26, INK, true), margin(FULL, WRAP, 20));
        LinearLayout tools = box(false);
        tools.setGravity(Gravity.CENTER_VERTICAL);
        CheckBox alerts = new CheckBox(this);
        alerts.setId(R.id.alert);
        alerts.setMinHeight(dp(48));
        alerts.setChecked(sound);
        alerts.setTextColor(MUTED);
        alerts.setText(sound ? R.string.alerts_on : R.string.alerts_off);
        alerts.setOnCheckedChangeListener((v, checked) -> {
            sound = checked;
            alerts.setText(sound ? R.string.alerts_on : R.string.alerts_off);
            if (sound) chime();
        });
        retry = action(R.string.refresh, true);
        retry.setId(R.id.refresh);
        retry.setOnClickListener(v -> refresh());
        tools.addView(alerts, new LinearLayout.LayoutParams(0, WRAP, 1));
        tools.addView(retry);
        page.addView(tools, margin(FULL, WRAP, 10));
        message = label(getString(R.string.loading), 14, MUTED, false);
        message.setId(R.id.message);
        message.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        page.addView(message, margin(FULL, WRAP, 14));
        relayNotice = label("", 14, WARN, true);
        relayNotice.setVisibility(View.GONE);
        relayNotice.setBackground(shape(0xffffeedf, 12, 0));
        pad(relayNotice, 14, 10);
        page.addView(relayNotice, margin(FULL, WRAP, 9));
        ScrollView scroll = new ScrollView(this);
        feed = box(true);
        feed.setId(R.id.feed);
        scroll.addView(feed, new ScrollView.LayoutParams(FULL, WRAP));
        page.addView(scroll, margin(FULL, 0, 5, 1));
    }

    private void signOut(boolean expired) {
        generation++;
        HubClient previous = client;
        client = null;
        main.removeCallbacks(update);
        reading = false;
        notified.clear();
        latest = null;
        message = null;
        relayNotice = null;
        retry = null;
        feed = null;
        if (!expired && previous != null) worker.execute(previous::signOut);
        loginView(expired ? R.string.expired : 0);
    }

    private void refresh() {
        if (client == null || !visible || reading) return;
        main.removeCallbacks(update);
        reading = true;
        retry.setEnabled(false);
        int request = generation;
        HubClient current = client;
        worker.execute(() -> {
            try {
                HubClient.Board board = current.read();
                main.post(() -> {
                    if (generation != request) return;
                    reading = false;
                    retry.setEnabled(true);
                    if (!visible) return;
                    latest = board;
                    List<String> failed = new ArrayList<>();
                    for (HubClient.Lane lane : board.unavailable) failed.add(laneTitle(lane));
                    message.setTextColor(board.complete() ? MUTED : WARN);
                    message.setText(board.complete() ? getString(R.string.time, clock(Instant.now())) :
                            getString(R.string.partial, TextUtils.join(", ", failed)));
                    relayNotice.setVisibility(board.relayStatusUnknown || board.relayFailures > 0 ? View.VISIBLE : View.GONE);
                    relayNotice.setText(board.relayStatusUnknown ? getString(R.string.relay_unknown) :
                            getString(R.string.relay_down, board.relayFailures));
                    cards(board);
                    boolean ring = false;
                    for (HubClient.Ticket t : board.tickets) {
                        if (t.needsAlert(Instant.now()) && notified.add(t.key)) ring = true;
                    }
                    if (sound && ring) chime();
                    main.postDelayed(update, INTERVAL_MS);
                });
            } catch (HubClient.Problem expired) {
                main.post(() -> { if (generation == request) signOut(true); });
            }
        });
    }

    private void chime() {
        try {
            ToneGenerator beeper = new ToneGenerator(AudioManager.STREAM_NOTIFICATION, 85);
            beeper.startTone(ToneGenerator.TONE_PROP_BEEP2, 600);
            main.postDelayed(beeper::release, 850);
        } catch (RuntimeException noAudioDevice) {
            sound = false;
            CheckBox toggle = findViewById(R.id.alert);
            if (toggle != null) toggle.setChecked(false);
        }
    }

    private String laneTitle(HubClient.Lane lane) {
        return getString(lane == HubClient.Lane.PLATFORM ? R.string.platform :
                lane == HubClient.Lane.WEBSITE ? R.string.website : R.string.direct);
    }
    private String source(HubClient.Ticket ticket) {
        if (ticket.lane != HubClient.Lane.PLATFORM) return laneTitle(ticket.lane);
        switch (ticket.channel) {
            case "uber_eats": return "Uber Eats";
            case "doordash": return "DoorDash";
            case "skip": return "Skip";
            case "tgtg": return "Too Good To Go";
            default: return laneTitle(ticket.lane);
        }
    }

    private void cards(HubClient.Board board) {
        feed.removeAllViews();
        if (board.tickets.isEmpty()) {
            LinearLayout note = panel();
            note.addView(label(getString(board.canConfirmEmpty() ? R.string.none : R.string.check_failed), 19, INK, true));
            if (board.canConfirmEmpty()) note.addView(label(getString(R.string.hint), 15, MUTED, false), margin(FULL, WRAP, 8));
            feed.addView(note, margin(FULL, WRAP, 12));
            return;
        }
        boolean multiple = new HashSet<>(board.kitchenByTicket.values()).size() > 1;
        int columns = Math.max(1, Math.min(3, getResources().getConfiguration().screenWidthDp / 350));
        LinearLayout row = null;
        int count = 0;
        for (HubClient.Ticket t : board.tickets) {
            if (count++ % columns == 0) {
                row = box(false);
                feed.addView(row, margin(FULL, WRAP, 12));
            }
            LinearLayout tile = panel();
            LinearLayout.LayoutParams cell = new LinearLayout.LayoutParams(0, WRAP, 1);
            if (columns > 1) cell.setMargins(dp(5), 0, dp(5), 0);
            row.addView(tile, cell);
            boolean future = t.future(Instant.now());
            TextView state = label(future ? getString(R.string.later, clock(t.scheduled)) :
                    getString(statusLabel(t.status)), 13, future ? WARN : BLUE, true);
            state.setBackground(shape(future ? 0xffffeedf : 0xffe9efff, 10, 0));
            pad(state, 12, 6);
            tile.addView(state, margin(WRAP, WRAP, 0));
            tile.addView(label(source(t) + "   #" + t.number, 22, INK, true), margin(FULL, WRAP, 12));
            if (multiple && board.kitchenByTicket.containsKey(t.key))
                tile.addView(label(getString(R.string.kitchen, board.kitchenByTicket.get(t.key)), 14, MUTED, true));
            if (!t.placed.equals(Instant.EPOCH))
                tile.addView(label(clock(t.placed), 14, MUTED, false), margin(FULL, WRAP, 2));
            View rule = new View(this);
            rule.setBackgroundColor(0xffe1e7f0);
            tile.addView(rule, margin(FULL, dp(1), 14));
            if (t.items.isEmpty()) tile.addView(label(getString(R.string.no_details), 15, MUTED, false));
            for (String item : t.items) tile.addView(label(item, 17, INK, false), margin(FULL, WRAP, 10));
        }
        while (count++ % columns != 0) row.addView(new View(this), new LinearLayout.LayoutParams(0, 0, 1));
    }

    private int statusLabel(String status) {
        switch (status) {
            case "new": return R.string.status_new;
            case "ready": return R.string.status_ready;
            case "dispatched": return R.string.status_dispatched;
            default: return R.string.status_kitchen;
        }
    }
    private static String clock(Instant t) {
        return DateTimeFormatter.ofPattern("HH:mm:ss").withZone(ZoneId.systemDefault()).format(t);
    }
    private int dp(int n) { return Math.round(n * getResources().getDisplayMetrics().density); }
    private void pad(View v, int x, int y) { v.setPadding(dp(x), dp(y), dp(x), dp(y)); }
    private LinearLayout.LayoutParams margin(int width, int height, int top) { return margin(width, height, top, 0); }
    private LinearLayout.LayoutParams margin(int width, int height, int top, int weight) {
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(width, height, weight);
        params.topMargin = dp(top);
        return params;
    }
    private GradientDrawable shape(int color, int radius, int border) {
        GradientDrawable bg = new GradientDrawable();
        bg.setCornerRadius(dp(radius));
        bg.setColor(color);
        if (border != 0) bg.setStroke(dp(1), border);
        return bg;
    }
    private LinearLayout box(boolean vertical) {
        LinearLayout l = new LinearLayout(this);
        l.setOrientation(vertical ? LinearLayout.VERTICAL : LinearLayout.HORIZONTAL);
        return l;
    }
    private LinearLayout panel() {
        LinearLayout tile = box(true);
        pad(tile, 20, 20);
        tile.setBackground(shape(WHITE, 18, 0xffdae3f1));
        return tile;
    }
    private ImageView logo(int size) {
        ImageView icon = new ImageView(this);
        icon.setLayoutParams(new LinearLayout.LayoutParams(dp(size), dp(size)));
        icon.setImageResource(R.drawable.foodhub);
        icon.setBackground(shape(BLUE, size / 4, 0));
        icon.setScaleType(ImageView.ScaleType.FIT_CENTER);
        icon.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        return icon;
    }
    private LinearLayout wordmark(int size) {
        LinearLayout name = box(false);
        name.addView(label("Food", size, INK, true));
        name.addView(label("Hub", size, BLUE, true));
        name.setContentDescription(getString(R.string.app_name));
        return name;
    }
    private TextView label(String text, int size, int color, boolean bold) {
        TextView v = new TextView(this);
        v.setText(text);
        v.setTextSize(size);
        v.setTextColor(color);
        v.setIncludeFontPadding(false);
        v.setTypeface(Typeface.create(bold ? "sans-serif-medium" : "sans-serif", Typeface.NORMAL));
        return v;
    }
    private EditText field(LinearLayout panel, int title, int id, boolean password) {
        TextView caption = label(getString(title), 14, INK, true);
        caption.setLabelFor(id);
        panel.addView(caption, margin(FULL, WRAP, password ? 16 : 28));
        EditText input = new EditText(this);
        input.setId(id);
        input.setSaveEnabled(false);
        input.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO);
        input.setInputType(InputType.TYPE_CLASS_TEXT | (password ?
                InputType.TYPE_TEXT_VARIATION_PASSWORD : InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS));
        input.setSingleLine(true);
        input.setImeOptions((password ? EditorInfo.IME_ACTION_DONE : EditorInfo.IME_ACTION_NEXT)
                | EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING);
        input.setTextColor(INK);
        input.setTextSize(17);
        input.setMinHeight(dp(52));
        input.setBackground(shape(0xfff9fbff, 12, 0xffbdcade));
        pad(input, 14, 6);
        panel.addView(input, margin(FULL, WRAP, 6));
        return input;
    }
    private Button action(int title, boolean primary) {
        Button button = new Button(this);
        button.setText(title);
        button.setAllCaps(false);
        button.setTextSize(15);
        button.setTextColor(primary ? WHITE : BLUE);
        button.setBackground(shape(primary ? BLUE : WHITE, 12, primary ? 0 : 0xffcfdaf1));
        button.setStateListAnimator(null);
        button.setMinHeight(dp(50));
        pad(button, 16, 8);
        return button;
    }
}
