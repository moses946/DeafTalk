/**
 * Background service worker. It makes DeafTalk's network requests (the content script's
 * page origin would subject them to mixed-content and private-network rules), opens the
 * settings page, and only fetches URLs on the allowlist.
 */
import { DEFAULT_SETTINGS, fetchAllowed, type ExtSettings, type FetchRequest, type FetchResponse } from './protocol.ts';

chrome.runtime.onInstalled.addListener((d) => {
  if (d.reason === 'install') void chrome.runtime.openOptionsPage();
});
chrome.action.onClicked.addListener(() => void chrome.runtime.openOptionsPage());

function toBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

async function doFetch(req: FetchRequest): Promise<FetchResponse & { dataBase64?: string }> {
  const settings = { ...DEFAULT_SETTINGS, ...((await chrome.storage.sync.get(null)) as Partial<ExtSettings>) };
  if (!fetchAllowed(req.url, settings.serverUrl)) return { ok: false, status: 0, headers: {}, error: 'blocked_url' };
  try {
    const body = req.bodyBase64 ? Uint8Array.from(atob(req.bodyBase64), (c) => c.charCodeAt(0)) : req.body;
    const res = await fetch(req.url, { method: req.method, headers: req.headers, body });
    const headers: Record<string, string> = {};
    for (const h of ['location', 'content-type']) {
      const v = res.headers.get(h);
      if (v) headers[h] = v;
    }
    if (req.binary && res.ok) return { ok: true, status: res.status, headers, dataBase64: toBase64(await res.arrayBuffer()) };
    return { ok: res.ok, status: res.status, headers, text: await res.text() };
  } catch (e) {
    return { ok: false, status: 0, headers: {}, error: e instanceof Error ? e.message : String(e) };
  }
}

chrome.runtime.onMessage.addListener((m, _sender, reply) => {
  if (m?.kind === 'open-options') void chrome.runtime.openOptionsPage();
  if (m?.kind === 'fetch') {
    void doFetch(m.req).then(reply);
    return true; // async reply
  }
});
