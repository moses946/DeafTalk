/**
 * Isolated-world content script. It is the only part with chrome.* APIs: it hands the
 * settings to the page-world engine and makes network requests for it, which keeps them
 * out of reach of the page's Content Security Policy (the background worker does the
 * fetching, and only for allowlisted URLs).
 */
import { DEFAULT_SETTINGS, TAG, withDefaults, type ExtSettings, type FetchRequest, type FetchResponse, type ToBridge, type ToPage, type Body } from './protocol.ts';

let settings: ExtSettings = DEFAULT_SETTINGS;

function post(msg: Body<ToPage>) {
  window.postMessage({ tag: TAG, dir: 'to-page', ...msg }, location.origin);
}

async function load() {
  const stored = (await chrome.storage.sync.get(null)) as Partial<ExtSettings>;
  settings = withDefaults(stored);
  post({ kind: 'settings', settings });
}

chrome.storage.onChanged.addListener(() => void load());

// The meeting's sound from the toolbar-icon capture (service worker -> here -> the page).
chrome.runtime.onMessage.addListener((m) => {
  if (m?.kind === 'tab-audio-pcm') post({ kind: 'tab-audio-pcm', pcm: m.pcm, rate: m.rate });
  if (m?.kind === 'tab-audio-state') post({ kind: 'tab-audio-state', on: !!m.on, error: m.error });
});

async function doFetch(req: FetchRequest): Promise<FetchResponse> {
  // The background worker makes the request; binary bodies come back as base64.
  const r = (await chrome.runtime.sendMessage({ kind: 'fetch', req })) as FetchResponse & { dataBase64?: string };
  if (!r) return { ok: false, status: 0, headers: {}, error: 'no_response' };
  if (r.dataBase64) {
    const bin = atob(r.dataBase64);
    const data = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) data[i] = bin.charCodeAt(i);
    return { ok: r.ok, status: r.status, headers: r.headers, data: data.buffer };
  }
  return r;
}

window.addEventListener('message', (ev) => {
  if (ev.source !== window) return;
  const m = ev.data as ToBridge;
  if (!m || m.tag !== TAG || m.dir !== 'to-bridge') return;
  if (m.kind === 'hello') void load();
  if (m.kind === 'open-options') void chrome.runtime.sendMessage({ kind: 'open-options' });
  if (m.kind === 'nudge') {
    void chrome.runtime.sendMessage({ kind: 'nudge', on: m.on }).then((pinned) => post({ kind: 'icon-pinned', pinned: pinned !== false }), () => {});
  }
  if (m.kind === 'stop-capture') void chrome.runtime.sendMessage({ kind: 'stop-capture' });
  if (m.kind === 'save-consent') void chrome.storage.sync.set({ consented: true });
  if (m.kind === 'fetch') {
    void doFetch(m.req).then((res) => {
      const msg: ToPage = { tag: TAG, dir: 'to-page', kind: 'fetch-result', id: m.id, res };
      window.postMessage(msg, location.origin, res.data ? [res.data] : []);
    });
  }
});

void load();
