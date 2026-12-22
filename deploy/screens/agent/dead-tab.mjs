// Tabs whose process is gone: killed by the kernel when the relay host runs out of memory, or crashed. Playwright
// refuses every later call on such a page, a reload included, and cannot even connect to a browser that has one.
// The browser itself still answers on its debugging port: it says which tabs are dead and gives them a new process.
// The answer never depends on the page, so a slow or frozen one is not taken for a dead one.

const ASK_MS = 5000;
const LOAD_MS = 30_000;

/** Sends one command to one tab, past Playwright. Resolves with the events the browser sent before its answer. */
function ask(cdpUrl, id, method, params, ms) {
  return new Promise((resolve, reject) => {
    const events = [];
    const socket = new WebSocket(new URL(`/devtools/page/${encodeURIComponent(id)}`, cdpUrl).href.replace(/^http/, 'ws'));
    const end = (settle, value) => { clearTimeout(timer); socket.close(); settle(value); };
    const timer = setTimeout(() => end(reject, new Error(`${method} got no answer`)), ms);
    socket.onerror = () => end(reject, new Error(`${method} was refused`));
    socket.onopen = () => socket.send(JSON.stringify({ id: 1, method, params }));
    socket.onmessage = ({ data }) => {
      const message = JSON.parse(data);
      if (message.id !== 1) events.push(message.method);
      else if (message.error) end(reject, new Error(`${method} failed`));
      else end(resolve, events);
    };
  });
}

/** Every tab of the browser at `cdpUrl`: [{ id, url, dead }]. */
export async function listTabs(cdpUrl) {
  const res = await fetch(new URL('/json/list', cdpUrl), { redirect: 'error', signal: AbortSignal.timeout(ASK_MS) });
  const tabs = (await res.json()).filter((tab) => tab.type === 'page');
  return Promise.all(tabs.map(async ({ id, url }) => ({ id, url,
    dead: (await ask(cdpUrl, id, 'Inspector.enable', {}, ASK_MS).catch(() => [])).includes('Inspector.targetCrashed') })));
}

/** Loads a dead tab again at its own address: same tab, same profile, new process. */
export const loadAgain = (cdpUrl, { id, url }) => ask(cdpUrl, id, 'Page.navigate', { url }, LOAD_MS);
