/**
 * Small, guarded helpers for Google Meet's page. Meet's markup changes without notice, so
 * every helper looks for accessible labels (which change less than class names), fails
 * quietly, and reports whether it worked. Nothing in Firsthand depends on these succeeding:
 * the spoken announcement and the panel work without them.
 */

const q = <T extends Element = HTMLElement>(sel: string, root: ParentNode = document) => root.querySelector<T>(sel);
const qa = <T extends Element = HTMLElement>(sel: string, root: ParentNode = document) => [...root.querySelectorAll<T>(sel)];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function buttonByLabel(re: RegExp): HTMLElement | null {
  return (
    qa<HTMLElement>('button[aria-label], [role="button"][aria-label]').find((b) => re.test(b.getAttribute('aria-label') ?? '') && !b.closest('[data-firsthand]')) ??
    null
  );
}

export function inCall(): boolean {
  return !!buttonByLabel(/leave call/i);
}

function micButton(): HTMLElement | null {
  return (
    qa<HTMLElement>('[data-is-muted]').find((b) => /microphone/i.test(b.getAttribute('aria-label') ?? '')) ??
    buttonByLabel(/turn (on|off) microphone/i)
  );
}

/** true = muted, false = live, null = can't tell. */
export function micMuted(): boolean | null {
  const b = micButton();
  if (!b) return null;
  const m = b.getAttribute('data-is-muted');
  if (m === 'true' || m === 'false') return m === 'true';
  const label = b.getAttribute('aria-label') ?? '';
  if (/turn on microphone/i.test(label)) return true;
  if (/turn off microphone/i.test(label)) return false;
  return null;
}

export async function setMic(on: boolean): Promise<boolean> {
  const muted = micMuted();
  if (muted === null) return false;
  if (muted === !on) return true;
  micButton()?.click();
  for (let i = 0; i < 12; i++) {
    await sleep(25);
    if (micMuted() === !on) return true;
  }
  return micMuted() === !on;
}

export async function raiseHand(up: boolean): Promise<boolean> {
  const b = up ? buttonByLabel(/^raise hand/i) : buttonByLabel(/^lower hand/i);
  if (!b) return false;
  b.click();
  return true;
}

/** One line at a time: two posts at once would overwrite each other in Meet's message box. */
let chatQueue: Promise<unknown> = Promise.resolve();
export function postChat(text: string): Promise<boolean> {
  const p = chatQueue.then(() => postChatNow(text));
  chatQueue = p.catch(() => {});
  return p;
}

async function postChatNow(text: string): Promise<boolean> {
  let box = q<HTMLTextAreaElement>('textarea[aria-label*="message" i]');
  if (!box) {
    buttonByLabel(/chat with everyone|open chat|^chat/i)?.click();
    for (let i = 0; i < 10 && !box; i++) {
      await sleep(150);
      box = q<HTMLTextAreaElement>('textarea[aria-label*="message" i]');
    }
  }
  if (!box) return false;
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
  setter?.call(box, text);
  box.dispatchEvent(new Event('input', { bubbles: true }));
  await sleep(50);
  const send = buttonByLabel(/send (a )?message/i);
  if (send && !(send as HTMLButtonElement).disabled) send.click();
  else box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, bubbles: true }));
  return true;
}

/**
 * Run `fn` with Meet's microphone switched on, then put it back as it was. Overlapping
 * calls share one unmute, and the mic goes back to muted shortly after the last one ends.
 */
let leases = 0;
let restoreMute = false;
let restoreTimer: ReturnType<typeof setTimeout> | undefined;
let holdOpen = false;
/** Meet needs a moment after unmuting before sound really goes out; without it the first words are cut. */
const UNMUTE_SETTLE_MS = 450;

/**
 * Keep Meet's mic open between lines. Used when the real microphone is not in the mix, so an
 * open mic sends only silence and Firsthand's voice, and lines start without an unmute delay.
 */
export function setHoldMicOpen(on: boolean) {
  holdOpen = on;
}

export async function withMicOn<T>(fn: () => Promise<T>): Promise<T> {
  clearTimeout(restoreTimer);
  if (leases++ === 0) {
    const muted = micMuted();
    const unmuted = muted === true && (await setMic(true));
    restoreMute = unmuted && !holdOpen;
    if (unmuted) await sleep(UNMUTE_SETTLE_MS);
  }
  try {
    return await fn();
  } finally {
    if (--leases === 0 && restoreMute) {
      restoreTimer = setTimeout(() => {
        if (leases === 0) void setMic(false);
      }, 1200);
    }
  }
}
