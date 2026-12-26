/** Messages between the page-world engine and the isolated-world bridge (window.postMessage). */

export const TAG = '__firsthand__';

/** Omit that keeps a union a union. */
export type Body<T> = T extends unknown ? Omit<T, 'tag' | 'dir'> : never;

export interface ExtSettings {
  enabled: boolean;
  name: string;
  serverUrl: string;
  voice: 'default-female' | 'default-male';
  announce: boolean;
  reviewBeforeSpeaking: boolean;
  handsFree: boolean;
  /** The user agreed to the privacy step in the panel. */
  consented: boolean;
  /** Say "James is signing" when a turn starts, so people wait for the words. */
  sayImSigning: boolean;
  /** With review off, show each sentence this long before it is spoken, so Esc can stop it. */
  stopWindowMs: number;
  /** Post one chat line telling the meeting that Firsthand is on. */
  tellMeeting: boolean;
  /** Speak locked words in chunks while still signing (needs review off). Costs accuracy. */
  speakEarly: boolean;
  includeMic: boolean;
  /** Also play Firsthand's voice on this computer (for testing alone; use headphones). */
  monitorOwnVoice: boolean;
  captionSize: number;
  model: 'iris.5.glance' | 'iris.5.view' | 'iris.5.gaze';
  avatar: string;
  autoSlg: 'detect' | 'on' | 'off';
  sampleMode: boolean;
}

export const DEFAULT_SETTINGS: ExtSettings = {
  enabled: true,
  name: '',
  serverUrl: 'https://firsthand-74uy.onrender.com',
  voice: 'default-female',
  announce: false,
  reviewBeforeSpeaking: false,
  handsFree: true,
  sayImSigning: true,
  stopWindowMs: 1500,
  tellMeeting: true,
  consented: false,
  speakEarly: false,
  includeMic: false,
  monitorOwnVoice: false,
  captionSize: 24,
  model: 'iris.5.view',
  avatar: 'v2-subject-2',
  autoSlg: 'detect',
  sampleMode: false,
};

/**
 * Stored settings over the defaults. Settings saved before whole-sentence recognition
 * (they have `speakWhileSigning`, not `speakEarly`) move from Glance, the old default, to View.
 */
export function withDefaults(stored: Record<string, unknown>): ExtSettings {
  const s = { ...DEFAULT_SETTINGS, ...(stored as Partial<ExtSettings>) };
  if ('speakWhileSigning' in stored && !('speakEarly' in stored) && s.model === 'iris.5.glance') s.model = 'iris.5.view';
  delete (s as Record<string, unknown>).speakWhileSigning;
  // The hosted server moved when DeafTalk became Firsthand.
  if (/^https:\/\/deaftalk-hbc0\.onrender\.com\/?$/.test(s.serverUrl)) s.serverUrl = DEFAULT_SETTINGS.serverUrl;
  return s;
}

export interface FetchRequest {
  url: string;
  method: string;
  headers?: Record<string, string>;
  body?: string;
  /** A binary body (a video clip), base64-encoded for the trip through extension messaging. */
  bodyBase64?: string;
  binary?: boolean;
}

export interface FetchResponse {
  ok: boolean;
  status: number;
  headers: Record<string, string>;
  text?: string;
  data?: ArrayBuffer;
  error?: string;
}

export type ToBridge =
  | { tag: typeof TAG; dir: 'to-bridge'; kind: 'hello' }
  | { tag: typeof TAG; dir: 'to-bridge'; kind: 'fetch'; id: number; req: FetchRequest }
  | { tag: typeof TAG; dir: 'to-bridge'; kind: 'open-options' }
  | { tag: typeof TAG; dir: 'to-bridge'; kind: 'save-consent' }
  | { tag: typeof TAG; dir: 'to-bridge'; kind: 'stop-capture' }
  /** Mark the toolbar icon while the user still has to click it. */
  | { tag: typeof TAG; dir: 'to-bridge'; kind: 'nudge'; on: boolean };

export type ToPage =
  | { tag: typeof TAG; dir: 'to-page'; kind: 'settings'; settings: ExtSettings }
  | { tag: typeof TAG; dir: 'to-page'; kind: 'fetch-result'; id: number; res: FetchResponse }
  /** The meeting's sound captured by the toolbar icon: 16-bit mono PCM, base64. */
  | { tag: typeof TAG; dir: 'to-page'; kind: 'tab-audio-pcm'; pcm: string; rate: number }
  | { tag: typeof TAG; dir: 'to-page'; kind: 'tab-audio-state'; on: boolean; error?: string }
  | { tag: typeof TAG; dir: 'to-page'; kind: 'icon-pinned'; pinned: boolean };

/** URLs the bridge will fetch for the page: our server's two routes and Sign-Speak's call endpoints. */
export function fetchAllowed(url: string, serverUrl: string): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (u.origin === 'https://api.sign-speak.com' && u.pathname.startsWith('/v1/realtime/calls')) return true;
  try {
    const s = new URL(serverUrl);
    return u.origin === s.origin && ['/api/session', '/api/speak', '/api/recognize', '/api/sign'].includes(u.pathname);
  } catch {
    return false;
  }
}
