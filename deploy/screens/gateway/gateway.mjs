// Screens gateway: one address for every screen of the relay host (deploy/screens/gateway). Pure rules in gateway-lib.mjs.
//   GET /s01/…  → the s01 screen's web view (http + its live websocket), path kept, headers made embeddable by Food Hub.
//   GET /healthz → "ok" (no password; for the host's health check).
// Settings: SCREENS (s01,s02,…), FOODHUB_ORIGIN (https://foodhub.on2go.ca), SCREENS_VIEW_USER / SCREENS_VIEW_PASSWORD
// (the same view sign-in as the screens, asked once for all), PORT (8080), GATEWAY_UPSTREAM ("{screen}:3000").
import crypto from 'node:crypto';
import http from 'node:http';
import net from 'node:net';
import { basicOk, frameAncestors, needsSlash, rewriteHeaders, screenOf, upstreamOf } from './gateway-lib.mjs';

const env = (k, d = '') => (process.env[k] ?? d).trim();
const SCREENS = env('SCREENS').split(',').map((s) => s.trim()).filter(Boolean);
const POLICY = frameAncestors(env('FOODHUB_ORIGIN'));
const USER = env('SCREENS_VIEW_USER');
const PASSWORD = env('SCREENS_VIEW_PASSWORD');
const TEMPLATE = env('GATEWAY_UPSTREAM', '{screen}:3000');
const PORT = Number(env('PORT', '8080')) || 8080;

const AGENT_TOKEN = env('FOODHUB_SCREENS_AGENT_TOKEN');
// Match the Hub's minimum token length. Liveness remains available when viewing is disabled.
const signedViews = AGENT_TOKEN.length >= 24;
if (!signedViews && (!USER || !PASSWORD)) console.error('Screen viewing disabled: no valid authentication method configured.');
// Signed view link issued by Food Hub to a signed-in user: ?fh_exp=<unix>&fh_sig=HMAC(agent token, "screens-view:"+exp).
// Valid link sets a short cookie so the screen's assets/websocket (no query) pass too. Gateway then injects the
// screens' own Basic sign-in upstream server-side: the view password never reaches the browser.
const sigFor = (exp) => crypto.createHmac('sha256', AGENT_TOKEN).update(`screens-view:${exp}`).digest('hex');
const sigOk = (exp, sig) => {
  if (!signedViews || !/^\d+$/.test(exp || '') || Number(exp) * 1000 < Date.now()) return false;
  const want = Buffer.from(sigFor(exp)); const got = Buffer.from(sig || '');
  return want.length === got.length && crypto.timingSafeEqual(want, got);
};
const tokenAuth = (req, url) => {
  if (sigOk(url.searchParams.get('fh_exp'), url.searchParams.get('fh_sig'))) return 'link';
  const m = /(?:^|;\s*)fh_view=(\d+)\.([0-9a-f]+)/.exec(req.headers.cookie || '');
  return m && sigOk(m[1], m[2]) ? 'cookie' : null;
};
const basicAuth = (req) => basicOk(req.headers.authorization, USER, PASSWORD, crypto.timingSafeEqual);
// The viewer's short-lived authorization belongs to this gateway only. Keep
// unrelated screen parameters and cookies, including for websocket upgrades.
function screenPath(url) {
  const path = new URL(url);
  if (path.searchParams.has('fh_exp') || path.searchParams.has('fh_sig')) {
    path.searchParams.delete('fh_exp');
    path.searchParams.delete('fh_sig');
  }
  return path.pathname + path.search;
}
function screenCookies(header) {
  return (header || '').split(';').map((c) => c.trim()).filter((c) => c && !/^fh_view\s*=/.test(c)).join('; ');
}
const upstreamAuth = () => 'Basic ' + Buffer.from(`${USER}:${PASSWORD}`).toString('base64');
const cookieHeader = (url) => `fh_view=${url.searchParams.get('fh_exp')}.${url.searchParams.get('fh_sig')}; Path=/; Max-Age=3600; HttpOnly; Secure; SameSite=None; Partitioned`;
const deny = (res) => { res.writeHead(401, { 'www-authenticate': 'Basic realm="TAKATAK screens", charset="UTF-8"', 'content-type': 'text/plain; charset=utf-8' }); res.end('Sign in to the screens (relay host view password).'); };

const server = http.createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://gateway.local');
  if (url.pathname === '/healthz') { res.writeHead(200, { 'content-type': 'text/plain' }); res.end('ok'); return; }
  const screen = screenOf(url.pathname, SCREENS);
  if (!screen) { res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }); res.end('No such screen.'); return; }
  const via = tokenAuth(req, url);
  if (!basicAuth(req) && !via) return deny(res);
  // All authenticated responses can contain merchant data, including cookie and Basic requests.
  const viewHeaders = { 'cache-control': 'private, no-store', ...(via === 'link' ? { 'set-cookie': cookieHeader(url) } : {}) };
  if (needsSlash(url.pathname, screen)) {
    url.pathname += '/';
    res.writeHead(via === 'link' ? 302 : 301, { location: screenPath(url), ...viewHeaders });
    res.end();
    return;
  }
  const up = upstreamOf(screen, TEMPLATE);
  const headers = { ...req.headers, 'x-forwarded-proto': 'https', 'x-forwarded-host': req.headers.host ?? '' };
  const cookies = screenCookies(headers.cookie);
  if (cookies) headers.cookie = cookies;
  else delete headers.cookie;
  if (via) headers.authorization = upstreamAuth();
  const fwd = http.request({ host: up.host, port: up.port, method: req.method, path: screenPath(url), headers }, (r) => {
    if (res.destroyed) { r.destroy(); return; }
    res.writeHead(r.statusCode ?? 502, { ...rewriteHeaders(r.headers, POLICY), ...viewHeaders });
    r.pipe(res);
  });
  // A finished request body does not mean the viewer has left. Only release
  // this request if its downstream response closed before it could finish.
  res.once('close', () => { if (!res.writableFinished) fwd.destroy(); });
  fwd.on('error', () => {
    if (res.destroyed || res.writableEnded) return;
    if (!res.headersSent) res.writeHead(502, { 'content-type': 'text/plain; charset=utf-8', ...viewHeaders });
    res.end(`Screen ${screen} is not answering (is its container running?).`);
  });
  req.pipe(fwd);
});

// The screen's live view is a websocket: same checks, then the raw connection is passed through both ways.
server.on('upgrade', (req, socket, head) => {
  const url = new URL(req.url ?? '/', 'http://gateway.local');
  const screen = screenOf(url.pathname, SCREENS);
  const via = tokenAuth(req, url);
  if (!screen || (!basicAuth(req) && !via)) { socket.end('HTTP/1.1 401 Unauthorized\r\nconnection: close\r\n\r\n'); return; }
  const up = upstreamOf(screen, TEMPLATE);
  let abandoned = false;
  const upstream = net.connect(up.port, up.host, () => {
    if (abandoned || socket.destroyed) { upstream.destroy(); return; }
    const lines = [`${req.method} ${screenPath(url)} HTTP/${req.httpVersion}`];
    for (let i = 0; i < req.rawHeaders.length; i += 2) {
      const name = req.rawHeaders[i].toLowerCase();
      if (via && name === 'authorization') continue;
      if (name === 'cookie') {
        const cookies = screenCookies(req.rawHeaders[i + 1]);
        if (cookies) lines.push(`cookie: ${cookies}`);
        continue;
      }
      lines.push(`${req.rawHeaders[i]}: ${req.rawHeaders[i + 1]}`);
    }
    if (via) lines.push(`authorization: ${upstreamAuth()}`);
    upstream.write(`${lines.join('\r\n')}\r\n\r\n`);
    if (head?.length) upstream.write(head);
    socket.pipe(upstream).pipe(socket);
  });
  // An upgrade can disappear before the remote connect callback. Do not
  // forward headers or retain the corresponding socket for a vanished peer.
  socket.once('close', () => { abandoned = true; upstream.destroy(); });
  const close = () => { socket.destroy(); upstream.destroy(); };
  upstream.on('error', close);
  socket.on('error', close);
});

server.listen(PORT, () => console.log(`Screens gateway on :${PORT} for ${SCREENS.length} screen(s); framed by ${POLICY}`));
