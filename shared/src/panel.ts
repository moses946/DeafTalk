/**
 * The Firsthand panel, in two parts: the meeting signed by the avatar (with the line it is
 * signing), and you (the line being spoken for you, with Correct). Everything else appears
 * only while it is needed.
 * Rendered into a shadow root so the host page's styles cannot reach it, and vice versa.
 * The structure is built once; each snapshot only updates text and visibility, so focus
 * and the caret in the review box are never lost.
 */
import type { Controller, Snapshot } from './controller.ts';
import themeCss from './theme.css';
import logoSvg from '../../brand/icon-small.svg';
import { setHTML } from './html.ts';

export interface PanelOptions {
  /** Where the panel floats. In the web demo it is placed inline instead. */
  floating?: boolean;
  captionSize?: number;
  /** Keyboard shortcut to start/finish signing, matched against `KeyboardEvent` (Alt+S by default). */
  hotkey?: (e: KeyboardEvent) => boolean;
  onSettings?: () => void;
  /**
   * Set where starting takes a click on the extension's toolbar icon (Meet): the panel then points
   * to it, and calls this when the pointer appears or goes away.
   */
  onNudge?: (on: boolean) => void;
  /** A visible label for non-live modes, e.g. "Sample". */
  badge?: string;
}

const TURN_LABEL: Record<Snapshot['turn'], string> = {
  off: 'Off',
  connecting: 'Connecting',
  waiting: 'Waiting',
  ready: 'Ready',
  signing: 'Signing',
  reviewing: 'Check text',
  speaking: 'Speaking',
  error: 'Problem',
};

export class Panel {
  readonly host: HTMLElement;
  private root: ShadowRoot;
  private $: Record<string, HTMLElement> = {};
  private last: Snapshot | null = null;
  private nudging = false;

  constructor(
    private c: Controller,
    mount: HTMLElement,
    private o: PanelOptions = {},
  ) {
    this.host = document.createElement('firsthand-panel');
    this.host.setAttribute('data-firsthand', '');
    if (o.floating !== false) {
      Object.assign(this.host.style, { position: 'fixed', right: '16px', bottom: '96px', zIndex: '2147483646' });
    }
    this.root = this.host.attachShadow({ mode: 'open' });
    setHTML(this.root as unknown as Element, `<style>${themeCss}</style>${TEMPLATE}`);
    for (const el of this.root.querySelectorAll<HTMLElement>('[data-el]')) this.$[el.dataset.el!] = el;
    if (o.captionSize) this.root.querySelector<HTMLElement>('.dt-root')!.style.setProperty('--dt-caption-size', `${o.captionSize}px`);
    mount.appendChild(this.host);
    this.wire();
    c.subscribe((s) => this.render(s));
  }

  private wire() {
    const { $, c } = this;
    $.connect.addEventListener('click', () => void c.start());
    $.startHere.addEventListener('click', () => void c.start());
    $.nudgeClose.addEventListener('click', () => ($.nudge.hidden = true));
    $.off.addEventListener('click', () => void c.turnOff());
    $.stop.addEventListener('click', () => c.stopPending());
    $.agree.addEventListener('click', () => void c.answerConsent(true));
    $.decline.addEventListener('click', () => void c.answerConsent(false));
    $.hearBtn.addEventListener('click', () => void c.hearMeeting());
    $.sign.addEventListener('click', () => this.toggleSign());
    $.speak.addEventListener('click', () => void c.submit(($.review as HTMLTextAreaElement).value));
    $.resign.addEventListener('click', () => c.resign());
    $.cancel.addEventListener('click', () => c.cancel());
    $.cancel2.addEventListener('click', () => c.cancel());
    $.review.addEventListener('input', () => c.editReview(($.review as HTMLTextAreaElement).value));
    $.review.addEventListener('keydown', (e) => {
      const k = e as KeyboardEvent;
      if (k.key === 'Enter' && !k.shiftKey) {
        k.preventDefault();
        void c.submit(($.review as HTMLTextAreaElement).value);
      }
      if (k.key === 'Escape') c.cancel();
    });
    $.pause.addEventListener('click', () => void c.togglePause());
    $.soundOn.addEventListener('click', () => c.enableSound());
    $.spokenList.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-id]');
      if (b) c.correct(Number(b.dataset.id));
    });
    $.minimize.addEventListener('click', () => {
      const root = this.root.querySelector('.dt-panel')!;
      const min = root.classList.toggle('dt-minimized');
      $.minimize.setAttribute('aria-expanded', String(!min));
      $.minimize.textContent = min ? '+' : '–';
      $.minimize.setAttribute('aria-label', min ? 'Show panel' : 'Hide panel');
    });
    $.badge.hidden = !this.o.badge;
    $.badge.textContent = this.o.badge ?? '';
    $.settings.addEventListener('click', () => this.o.onSettings?.());
    if (!this.o.onSettings) $.settings.hidden = true;

    const hotkey = this.o.hotkey ?? ((e: KeyboardEvent) => e.altKey && !e.ctrlKey && !e.metaKey && e.code === 'KeyS');
    window.addEventListener(
      'keydown',
      (e) => {
        // Esc stops the sentence about to be spoken, wherever the focus is in Meet.
        if (e.key === 'Escape' && this.c.snap.pending) {
          e.preventDefault();
          e.stopPropagation();
          this.c.stopPending();
          return;
        }
        if (hotkey(e)) {
          e.preventDefault();
          e.stopPropagation();
          this.toggleSign();
        }
      },
      true,
    );
    if (this.o.floating !== false) this.makeDraggable();
  }

  /** Say where the icon really is: in the toolbar, or behind the puzzle piece. */
  setIconPinned(pinned: boolean) {
    const where = pinned
      ? 'It is at the top right of Chrome, marked with a yellow “!”.'
      : 'Click the puzzle piece at the top right of Chrome, then Firsthand for Google Meet.';
    this.$.nudgeWhere.textContent = where;
    this.$.noticeWhere.textContent = where;
  }

  private toggleSign() {
    const t = this.c.snap.turn;
    if (t === 'ready') void this.c.beginSign();
    else if (t === 'signing') this.c.endSign();
  }

  private render(s: Snapshot) {
    const { $ } = this;
    const prev = this.last;
    this.last = s;
    const live = !['off', 'error', 'connecting', 'waiting'].includes(s.turn);

    // Header: one status pill.
    const turnLabel = s.speaking && s.turn === 'ready' ? TURN_LABEL.speaking : TURN_LABEL[s.turn];
    $.status.textContent = turnLabel + (s.turn === 'waiting' && s.queuePosition ? ` #${s.queuePosition}` : '');
    $.status.dataset.turn = s.speaking && s.turn === 'ready' ? 'speaking' : s.turn;

    // ---- Part 1: the meeting, signed. Avatar with what it is signing over it. ----
    const video = $.avatar as HTMLVideoElement;
    if (s.avatarClip) {
      // Play each clip once: a new clip, or the same one for a new sentence. Not when it ends.
      if (s.avatarClip !== prev?.avatarClip || (s.avatarText && s.avatarText !== prev?.avatarText)) {
        video.srcObject = null;
        video.src = s.avatarClip;
        video.currentTime = 0;
        video.play().catch(() => {});
      }
    } else if (s.avatar && video.srcObject !== s.avatar) {
      video.removeAttribute('src');
      video.srcObject = s.avatar;
      video.play().catch(() => {});
    } else if (!s.avatar && video.srcObject) video.srcObject = null;
    $.avatarEmpty.hidden = !!(s.avatar || s.avatarClip);
    $.avatarEmpty.textContent =
      s.turn === 'waiting' ? 'Waiting for a free interpreter slot…' : s.turn === 'connecting' ? 'Connecting…' : 'The signing avatar appears here.';
    // The caption under the avatar: what it is signing now, else what is being said, else the last line.
    const caption = s.avatarText || s.liveCaption || s.captions[s.captions.length - 1] || '';
    $.caption.hidden = !caption;
    $.caption.classList.toggle('dt-avatar-says', !!s.avatarText);
    $.caption.classList.toggle('dt-live', !s.avatarText && !!s.liveCaption);
    if ($.caption.textContent !== caption) $.caption.textContent = caption;
    // Screen readers get finished lines only, not every partial word.
    if (prev && s.captions.length > prev.captions.length) $.srCaptions.textContent = s.captions[s.captions.length - 1];
    $.off.hidden = s.turn === 'off' || s.turn === 'error';
    // Offered when Start's request to share the tab's sound was declined, or the share was stopped.
    $.hear.hidden = !s.canHearMeeting || s.clipMode || s.hearingMeeting || !live || !!caption;

    // ---- Part 2: you. What is being said for you, and Correct. ----
    $.consent.hidden = !s.askConsent;
    $.meeting.hidden = s.askConsent;
    if (s.askConsent && !prev?.askConsent) {
      // The toolbar icon can ask while the panel is minimized: open it, so the question is seen.
      if (this.root.querySelector('.dt-minimized')) $.minimize.click();
      $.agree.focus();
    }
    const stopped = (s.turn === 'off' || s.turn === 'error') && !s.askConsent;
    // Where the toolbar icon starts Firsthand, point to it until it has been clicked.
    const nudge = !!this.o.onNudge && stopped && !s.hearingMeeting;
    if (nudge !== this.nudging) {
      this.nudging = nudge;
      $.nudge.hidden = !nudge;
      this.o.onNudge?.(nudge);
    }
    $.notice.hidden = !nudge;
    if (nudge) $.meeting.hidden = true; // nothing to show yet, and it keeps the panel clear of the pointer
    $.connectRow.hidden = !stopped || (nudge && s.turn === 'off');
    $.connect.textContent = s.turn === 'error' ? 'Try again' : 'Start Firsthand';
    $.you.hidden = !live;

    // State line: hands-free, with Pause.
    $.handsFree.hidden = !s.handsFree;
    $.handsFreeText.textContent = s.paused ? 'Paused' : s.signerActive ? 'Signing detected' : 'Listening for signing';
    $.handsFree.dataset.active = String(s.signerActive && !s.paused);
    $.pause.textContent = s.paused ? 'Resume' : 'Pause';
    $.pause.setAttribute('aria-pressed', String(s.paused));

    // Push-to-sign, only when hands-free is off (Alt+S always works).
    $.signRow.hidden = s.handsFree || s.turn === 'reviewing';
    const signBtn = $.sign as HTMLButtonElement;
    signBtn.disabled = !(s.turn === 'ready' || s.turn === 'signing');
    signBtn.textContent = s.turn === 'signing' ? '✋ Done signing' : '🤟 Sign';
    signBtn.setAttribute('aria-pressed', String(s.turn === 'signing'));
    $.cancel.hidden = s.turn !== 'signing';

    // One line at a time: signing in progress, else speaking now, else the last line said.
    const reviewing = s.turn === 'reviewing';
    const signing = s.turn === 'signing';
    $.signingBox.hidden = !signing;
    if (signing) {
      setHTML(
        $.signingBox,
        s.signing.length
          ? s.signing.map((g) => `<span class="dt-seg" data-status="${g.status ?? 'final'}">${esc(g.text)}</span>`).join(' ')
          : `<span class="dt-hint dt-pulse">Reading your signing…</span>`,
      );
      $.signingBox.scrollTop = $.signingBox.scrollHeight;
    }
    $.pending.hidden = !s.pending;
    $.pendingText.textContent = s.pending;
    if (s.pending && s.pending !== prev?.pending) $.srStatus.textContent = `About to say: ${s.pending}. Press Escape to stop it.`;
    $.speakingNow.hidden = !s.nowSpeaking || signing || reviewing;
    $.speakingText.textContent = s.nowSpeaking;
    const last = s.spoken[s.spoken.length - 1];
    $.spokenBox.hidden = !last || !!s.nowSpeaking || signing || reviewing;
    if (!prev || prev.spoken !== s.spoken) {
      setHTML(
        $.spokenList,
        last
          ? `<li><span>${esc(last.text)}</span><button class="dt-link" type="button" data-id="${last.id}" aria-label="Correct: ${esc(last.text)}">Correct</button></li>`
          : '',
      );
    }
    $.idle.hidden = !!last || !!s.nowSpeaking || !!s.pending || signing || reviewing;
    $.idle.textContent = s.handsFree ? 'Sign toward the camera; your words are spoken here.' : 'Press Sign (or Alt+S), sign, then Done.';

    // Review (only when you asked to check, IRIS 5 is unsure, or you press Correct).
    $.reviewBox.hidden = !reviewing;
    const ta = $.review as HTMLTextAreaElement;
    if (reviewing && prev?.turn !== 'reviewing') {
      ta.value = s.review;
      ta.focus();
      ta.select();
      $.srStatus.textContent = s.correcting
        ? `Correcting: ${s.review}. Edit it and press Enter to say the correction.`
        : `Your signing reads: ${s.review}. Press Enter to speak it, or edit it first.`;
    }
    $.reviewLabel.textContent = s.correcting ? 'Correct what was said' : 'Check before it is spoken';
    ($.speak as HTMLButtonElement).textContent = s.correcting ? 'Say correction' : 'Speak';
    $.confidence.hidden = s.confidence == null && !s.sampleText;
    $.confidence.textContent = s.sampleText
      ? 'Sample sentence: IRIS 5 recognition was not available.'
      : s.confidence != null
        ? `IRIS 5 confidence ${Math.round(s.confidence * 100)}%${s.confidence < 0.6 ? ' (low, please check)' : ''}`
        : '';

    // Things that need you, only while they do.
    $.alert.hidden = !s.announcing;
    $.soundOn.hidden = !s.soundBlocked;
    if (s.soundBlocked && !prev?.soundBlocked) $.srStatus.textContent = 'Sound is blocked by the browser. Press the turn sound on button.';
    // "Spoken to the meeting" is obvious from the line itself; show only info and errors.
    const msg = s.message && s.message.kind !== 'success' ? s.message : null;
    $.message.hidden = !msg;
    $.message.dataset.kind = msg?.kind ?? '';
    $.message.textContent = msg?.text ?? '';
    if (s.message && s.message !== prev?.message) $.srStatus.textContent = s.message.text;
  }

  private makeDraggable() {
    const header = this.root.querySelector<HTMLElement>('.dt-header')!;
    let sx = 0, sy = 0, sr = 0, sb = 0, dragging = false;
    header.addEventListener('pointerdown', (e) => {
      if ((e.target as HTMLElement).closest('button')) return;
      dragging = true;
      sx = e.clientX;
      sy = e.clientY;
      const r = this.host.getBoundingClientRect();
      sr = window.innerWidth - r.right;
      sb = window.innerHeight - r.bottom;
      header.setPointerCapture(e.pointerId);
    });
    header.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      this.host.style.right = `${Math.max(0, sr - (e.clientX - sx))}px`;
      this.host.style.bottom = `${Math.max(0, sb - (e.clientY - sy))}px`;
    });
    header.addEventListener('pointerup', () => (dragging = false));
  }
}

function esc(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

const TEMPLATE = /* html */ `
<div class="dt-root">
  <div class="dt-nudge" data-el="nudge" role="status" hidden>
    <span class="dt-nudge-arrow" aria-hidden="true">↑</span>
    <span class="dt-logo" aria-hidden="true">${logoSvg}</span>
    <div><strong>Click the Firsthand icon to start</strong><p data-el="nudgeWhere">It is at the top right of Chrome, marked with a yellow “!”.</p></div>
    <button class="dt-icon" data-el="nudgeClose" type="button" aria-label="Close this message">✕</button>
  </div>
  <section class="dt-panel" role="region" aria-label="Firsthand">
    <div class="dt-header">
      <span class="dt-logo" aria-hidden="true">${logoSvg}</span>
      <h2 class="dt-title">Firsthand</h2>
      <span class="dt-badge" data-el="badge" hidden></span>
      <span class="dt-status" data-el="status" data-turn="off">Off</span>
      <button class="dt-icon" data-el="off" type="button" aria-label="Turn Firsthand off" title="Turn off" hidden>⏻</button>
      <button class="dt-icon" data-el="settings" type="button" aria-label="Settings" title="Settings">⚙</button>
      <button class="dt-icon" data-el="minimize" type="button" aria-expanded="true" aria-label="Hide panel" title="Hide">–</button>
    </div>
    <div class="dt-body">
      <section class="dt-meeting" data-el="meeting" aria-label="The meeting, signed">
        <div class="dt-stage">
          <div class="dt-avatar-wrap">
            <video class="dt-avatar" data-el="avatar" muted playsinline aria-label="Signing avatar"></video>
            <div class="dt-avatar-empty" data-el="avatarEmpty">The signing avatar appears here.</div>
          </div>
          <p class="dt-captions" data-el="caption" aria-hidden="true" hidden></p>
        </div>
        <div class="dt-hear" data-el="hear" hidden>
          <button class="dt-btn dt-btn-wide" data-el="hearBtn" type="button">Hear the meeting</button>
          <p class="dt-hint">Chrome will ask to share this tab. Keep tab audio on.</p>
        </div>
      </section>

      <section class="dt-consent" data-el="consent" aria-labelledby="dt-consent-title" hidden>
        <h3 id="dt-consent-title">Before you start</h3>
        <ul>
          <li>While Firsthand is on, your camera and the meeting's sound go to Sign-Speak, which may use them to improve its AI. The words you sign go to a voice service, ElevenLabs or Sign-Speak.</li>
          <li>AI turns your signing into English and speaks it as you. It can be wrong. You see each sentence first, and Esc stops it.</li>
          <li>A line in the chat tells the others you're using it.</li>
          <li>By starting, you accept Sign-Speak's <a href="https://www.sign-speak.com/legal/customer" target="_blank" rel="noopener">user agreement</a> and <a href="https://www.sign-speak.com/legal/privacy" target="_blank" rel="noopener">privacy policy</a>.</li>
        </ul>
        <div class="dt-actions">
          <button class="dt-btn dt-btn-primary" data-el="agree" type="button">I agree, start</button>
          <button class="dt-btn" data-el="decline" type="button">Not now</button>
        </div>
      </section>

      <div data-el="connectRow">
        <div class="dt-actions"><button class="dt-btn dt-btn-primary dt-btn-wide" data-el="connect" type="button">Start Firsthand</button></div>
      </div>
      <div class="dt-notice" data-el="notice" hidden>
        <p><strong>Click the Firsthand icon to start</strong></p>
        <p data-el="noticeWhere">It is at the top right of Chrome, marked with a yellow “!”.</p>
        <p class="dt-notice-alt">Can't find it? <button class="dt-link" data-el="startHere" type="button">Start Firsthand from here</button> and let Chrome share this tab with its audio.</p>
      </div>

      <section class="dt-you" data-el="you" aria-label="You" hidden>
        <div class="dt-you-head">
          <span class="dt-you-title">You</span>
          <span class="dt-handsfree" data-el="handsFree" hidden>
            <span class="dt-dot" aria-hidden="true"></span><span data-el="handsFreeText"></span>
            <button class="dt-link" data-el="pause" type="button" aria-pressed="false">Pause</button>
          </span>
        </div>
        <div class="dt-alert" data-el="alert" role="status" hidden>📣 Telling the meeting you're signing…</div>
        <div class="dt-line">
          <div class="dt-signing" data-el="signingBox" hidden aria-label="Your signing so far"></div>
          <div class="dt-pending" data-el="pending" hidden>
            <p><span class="dt-pending-label">About to say</span> <span data-el="pendingText"></span></p>
            <button class="dt-btn" data-el="stop" type="button" aria-keyshortcuts="Escape">Stop (Esc)</button>
          </div>
          <p class="dt-speaking" data-el="speakingNow" hidden><span class="dt-speaking-icon" aria-hidden="true">🔊</span> <span data-el="speakingText"></span></p>
          <div class="dt-spoken" data-el="spokenBox" hidden aria-label="Last thing said to the meeting"><ol data-el="spokenList"></ol></div>
          <p class="dt-hint" data-el="idle"></p>
        </div>
        <div class="dt-review" data-el="reviewBox" hidden>
          <label for="dt-review-text" data-el="reviewLabel">Check before it is spoken</label>
          <textarea id="dt-review-text" data-el="review" aria-describedby="dt-review-hint"></textarea>
          <p class="dt-confidence" data-el="confidence"></p>
          <p class="dt-visually-hidden" id="dt-review-hint">Enter speaks it to the meeting. Shift+Enter adds a line. Esc cancels.</p>
          <div class="dt-actions">
            <button class="dt-btn dt-btn-primary" data-el="speak" type="button">Speak</button>
            <button class="dt-btn" data-el="resign" type="button">Sign again</button>
            <button class="dt-btn" data-el="cancel2" type="button">Cancel</button>
          </div>
        </div>
        <div data-el="signRow" class="dt-actions" hidden>
          <button class="dt-btn dt-btn-primary dt-btn-wide" data-el="sign" type="button" aria-keyshortcuts="Alt+S">🤟 Sign</button>
          <button class="dt-btn" data-el="cancel" type="button" hidden>Cancel</button>
        </div>
      </section>

      <button class="dt-btn dt-btn-alert" data-el="soundOn" type="button" hidden>🔇 Sound is blocked: click to turn it on</button>
      <p class="dt-message" data-el="message" hidden></p>
      <div class="dt-visually-hidden" aria-live="polite" data-el="srCaptions"></div>
      <div class="dt-visually-hidden" aria-live="assertive" data-el="srStatus"></div>
    </div>
  </section>
</div>`;
