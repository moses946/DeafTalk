/**
 * Background service worker. It makes Firsthand's network requests (the content script's
 * page origin would subject them to mixed-content and private-network rules), opens the
 * settings page, only fetches URLs on the allowlist, and runs the meeting-audio capture
 * (toolbar icon -> chrome.tabCapture -> offscreen document -> the Meet tab).
 */
import { fetchAllowed, withDefaults, type ExtSettings, type FetchRequest, type FetchResponse } from './protocol.ts';

chrome.runtime.onInstalled.addListener((d) => {
  if (d.reason === 'install') void chrome.runtime.openOptionsPage();
});
// ---- Hearing the meeting: chrome.tabCapture through an offscreen document ---------------
// As in the Signvrse meeting capture extension: clicking Firsthand's toolbar icon (or Alt+Shift+D)
// on the Meet tab is the user gesture that lets Chrome capture that tab, with no picker.
const CAPTURE_KEY = 'firsthand-capture';

async function capturedTab(): Promise<number | null> {
  const d = await chrome.storage.session.get(CAPTURE_KEY);
  return (d[CAPTURE_KEY] as number | undefined) ?? null;
}

let offscreenReady: (() => void) | null = null;
async function ensureOffscreen() {
  if (await chrome.offscreen.hasDocument()) return;
  const ready = new Promise<void>((resolve) => {
    offscreenReady = resolve;
    setTimeout(resolve, 3000); // never hang the click on a lost "ready"
  });
  await chrome.offscreen.createDocument({
    url: 'offscreen.html',
    reasons: [chrome.offscreen.Reason.USER_MEDIA, chrome.offscreen.Reason.AUDIO_PLAYBACK],
    justification: 'Hear the Google Meet tab for captions and the signing avatar, and keep playing it to the speakers',
  });
  await ready;
}

function tellTab(tabId: number, msg: unknown) {
  return chrome.tabs.sendMessage(tabId, msg).catch(() => {});
}

async function startCapture(tabId: number) {
  try {
    const streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: tabId });
    await ensureOffscreen();
    const r = (await chrome.runtime.sendMessage({ target: 'offscreen', kind: 'start', streamId })) as { ok: boolean; error?: string };
    if (!r?.ok) throw new Error(r?.error ?? 'capture failed');
    await chrome.storage.session.set({ [CAPTURE_KEY]: tabId });
    void chrome.action.setBadgeText({ tabId, text: 'ON' });
    void chrome.action.setBadgeBackgroundColor({ tabId, color: '#00703c' });
    await tellTab(tabId, { kind: 'tab-audio-state', on: true });
  } catch (e) {
    await tellTab(tabId, { kind: 'tab-audio-state', on: false, error: e instanceof Error ? e.message : String(e) });
  }
}

async function stopCapture(notify = true) {
  const tabId = await capturedTab();
  await chrome.storage.session.remove(CAPTURE_KEY);
  if (await chrome.offscreen.hasDocument()) await chrome.offscreen.closeDocument().catch(() => {});
  if (tabId !== null) {
    void chrome.action.setBadgeText({ tabId, text: '' }).catch(() => {});
    if (notify) await tellTab(tabId, { kind: 'tab-audio-state', on: false });
  }
}

/** Mark the icon with "!" while the user still has to click it. Replies whether it is pinned. */
async function nudge(tabId: number, on: boolean): Promise<boolean> {
  if ((await capturedTab()) !== tabId) {
    await chrome.action.setBadgeBackgroundColor({ tabId, color: '#ffdd00' });
    await chrome.action.setBadgeText({ tabId, text: on ? '!' : '' });
  }
  return (await chrome.action.getUserSettings()).isOnToolbar !== false;
}

chrome.action.onClicked.addListener(async (tab) => {
  if (!tab.id || !tab.url?.startsWith('https://meet.google.com/')) return void chrome.runtime.openOptionsPage();
  // A second click on the same tab stops; a click on another Meet tab moves the capture there.
  const current = await capturedTab();
  if (current === tab.id) return void stopCapture();
  if (current !== null) await stopCapture();
  await startCapture(tab.id);
});

chrome.tabs.onRemoved.addListener(async (tabId) => {
  if ((await capturedTab()) === tabId) await stopCapture(false);
});


function toBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

async function doFetch(req: FetchRequest): Promise<FetchResponse & { dataBase64?: string }> {
  const settings = withDefaults(await chrome.storage.sync.get(null));
  if (!fetchAllowed(req.url, settings.serverUrl)) return { ok: false, status: 0, headers: {}, error: 'blocked_url' };
  try {
    const body = req.bodyBase64 ? Uint8Array.from(atob(req.bodyBase64), (c) => c.charCodeAt(0)) : req.body;
    const res = await fetch(req.url, { method: req.method, headers: req.headers, body });
    const headers: Record<string, string> = {};
    for (const h of ['location', 'content-type', 'x-firsthand-voice']) {
      const v = res.headers.get(h);
      if (v) headers[h] = v;
    }
    if (req.binary && res.ok) return { ok: true, status: res.status, headers, dataBase64: toBase64(await res.arrayBuffer()) };
    return { ok: res.ok, status: res.status, headers, text: await res.text() };
  } catch (e) {
    return { ok: false, status: 0, headers: {}, error: e instanceof Error ? e.message : String(e) };
  }
}

chrome.runtime.onMessage.addListener((m, sender, reply) => {
  // From the offscreen document (an extension page, not a tab): relay the meeting's sound.
  if (!sender.tab && sender.url?.endsWith('/offscreen.html')) {
    if (m?.kind === 'offscreen-ready') offscreenReady?.();
    if (m?.kind === 'tab-audio-pcm') void capturedTab().then((t) => t !== null && tellTab(t, m));
    if (m?.kind === 'tab-audio-ended') void stopCapture();
    return;
  }
  if (m?.kind === 'open-options') void chrome.runtime.openOptionsPage();
  if (m?.kind === 'stop-capture') {
    void capturedTab().then((t) => {
      if (t !== null && t === sender.tab?.id) void stopCapture();
    });
  }
  if (m?.kind === 'nudge' && sender.tab?.id) {
    void nudge(sender.tab.id, !!m.on).then(reply);
    return true; // async reply
  }
  if (m?.kind === 'fetch') {
    void doFetch(m.req).then(reply);
    return true; // async reply
  }
});
