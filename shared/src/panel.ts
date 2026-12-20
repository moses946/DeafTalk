/**
 * The DeafTalk panel: avatar, live captions, Sign button and review box.
 * Rendered into a shadow root so the host page's styles cannot reach it, and vice versa.
 * The structure is built once; each snapshot only updates text and visibility, so focus
 * and the caret in the review box are never lost.
 */
import type { Controller, Snapshot } from './controller.ts';
import themeCss from './theme.css';
import { setHTML } from './html.ts';

export interface PanelOptions {
  /** Where the panel floats. In the web demo it is placed inline instead. */
  floating?: boolean;
  captionSize?: number;
  /** Keyboard shortcut to start/finish signing, matched against `KeyboardEvent` (Alt+S by default). */
  hotkey?: (e: KeyboardEvent) => boolean;
  onSettings?: () => void;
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

  constructor(
    private c: Controller,
    mount: HTMLElement,
    private o: PanelOptions = {},
  ) {
    this.host = document.createElement('deaftalk-panel');
    this.host.setAttribute('data-deaftalk', '');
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
    $.connect.addEventListener('click', () => void c.connect());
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
      $.minimize.textContent = min ? 'Show' : 'Hide';
    });
    $.badge.hidden = !this.o.badge;
    $.badge.textContent = this.o.badge ?? '';
    $.settings.addEventListener('click', () => this.o.onSettings?.());
    if (!this.o.onSettings) $.settings.hidden = true;

    const hotkey = this.o.hotkey ?? ((e: KeyboardEvent) => e.altKey && !e.ctrlKey && !e.metaKey && e.code === 'KeyS');
    window.addEventListener(
      'keydown',
      (e) => {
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

  private toggleSign() {
    const t = this.c.snap.turn;
    if (t === 'ready') void this.c.beginSign();
    else if (t === 'signing') this.c.endSign();
  }

  private render(s: Snapshot) {
    const { $ } = this;
    const prev = this.last;
    this.last = s;

    const turnLabel = s.speaking && s.turn === 'ready' ? TURN_LABEL.speaking : TURN_LABEL[s.turn];
    $.status.textContent = turnLabel + (s.turn === 'waiting' && s.queuePosition ? ` (#${s.queuePosition})` : '');
    $.status.dataset.turn = s.speaking && s.turn === 'ready' ? 'speaking' : s.turn;

    // Connect / setup
    $.connectRow.hidden = !(s.turn === 'off' || s.turn === 'error');
    $.connect.textContent = s.turn === 'error' ? 'Try again' : 'Start DeafTalk';

    // Avatar
    const video = $.avatar as HTMLVideoElement;
    if (s.avatarClip) {
      if (s.avatarClip !== prev?.avatarClip || s.avatarText !== prev?.avatarText) {
        video.srcObject = null;
        video.src = s.avatarClip;
        video.currentTime = 0;
        video.play().catch(() => {});
      }
    } else if (s.avatar && video.srcObject !== s.avatar) {
      video.removeAttribute('src');
      video.srcObject = s.avatar;
      video.play().catch(() => {});
    }
    $.avatarEmpty.hidden = !!(s.avatar || s.avatarClip);
    $.avatarEmpty.textContent =
      s.turn === 'waiting' ? 'Waiting for a free interpreter slot…' : s.turn === 'connecting' ? 'Connecting…' : 'The signing avatar appears here.';
    $.avatarSays.hidden = !s.avatarText;
    $.avatarSays.textContent = s.avatarText ? `Signing: ${s.avatarText}` : '';

    // Meeting captions
    if (!prev || prev.captions !== s.captions || prev.liveCaption !== s.liveCaption) {
      const box = $.captions;
      const nearBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 40;
      const lines = s.captions.slice(-8).map((t) => `<p>${esc(t)}</p>`).join('');
      setHTML(box,
        `<div class="dt-caption-label" aria-hidden="true">Meeting</div>` +
        (lines || (s.liveCaption ? '' : `<p class="dt-live">Speech in the meeting appears here.</p>`)) +
        (s.liveCaption ? `<p class="dt-live">${esc(s.liveCaption)}</p>` : ''));
      if (nearBottom) box.scrollTop = box.scrollHeight;
      // Screen readers get finished lines only, not every partial word.
      if (prev && s.captions.length > prev.captions.length) $.srCaptions.textContent = s.captions[s.captions.length - 1];
    }

    // Sign controls
    const live = !['off', 'error', 'connecting', 'waiting'].includes(s.turn);
    $.signRow.hidden = !live || s.turn === 'reviewing';
    const signBtn = $.sign as HTMLButtonElement;
    signBtn.disabled = !(s.turn === 'ready' || s.turn === 'signing');
    signBtn.textContent = s.turn === 'signing' ? '✋ Done signing' : '🤟 Sign';
    signBtn.setAttribute('aria-pressed', String(s.turn === 'signing'));
    $.cancel.hidden = s.turn !== 'signing';

    // Hands-free: Sign-Speak Sign Activity Detection starts and stops recognition by itself.
    $.handsFree.hidden = !live || !s.handsFree || s.turn === 'reviewing';
    $.handsFreeText.textContent = s.paused
      ? 'Hands-free is paused: signing is not detected.'
      : s.signerActive
        ? 'Signing detected…'
        : 'Hands-free on: just sign toward the camera.';
    $.handsFreeText.classList.toggle('dt-pulse', s.signerActive && !s.paused);
    $.handsFree.dataset.active = String(s.signerActive && !s.paused);
    $.pause.textContent = s.paused ? 'Resume' : 'Pause';
    $.pause.setAttribute('aria-pressed', String(s.paused));

    // Lines already spoken, each correctable.
    if (!prev || prev.spoken !== s.spoken) {
      $.spokenBox.hidden = !s.spoken.length;
      setHTML($.spokenList, s.spoken
        .map((l) => `<li><span>${esc(l.text)}</span> <button class="dt-btn dt-btn-small" type="button" data-id="${l.id}" aria-label="Correct: ${esc(l.text)}">Correct</button></li>`)
        .join(''));
      $.spokenList.scrollTop = $.spokenList.scrollHeight;
    }
    $.speakingNow.hidden = !s.speaking;
    $.soundOn.hidden = !s.soundBlocked;
    if (s.soundBlocked && !prev?.soundBlocked) $.srStatus.textContent = 'Sound is blocked by the browser. Press the turn sound on button.';

    $.alert.hidden = !s.announcing;
    $.signingBox.hidden = s.turn !== 'signing';
    if (s.turn === 'signing') {
      setHTML($.signingBox, s.signing.length
        ? s.signing.map((g) => `<span class="dt-seg" data-status="${g.status ?? 'final'}">${esc(g.text)}</span>`).join(' ')
        : s.handsFree && !s.paused
          ? `<span class="dt-hint dt-pulse">Reading your signing…</span>`
          : `<span class="dt-hint dt-pulse">Sign to the camera now. Press <kbd>Alt</kbd>+<kbd>S</kbd> or “Done signing” when you finish.</span>`);
      $.signingBox.scrollTop = $.signingBox.scrollHeight;
    }

    // Review
    $.reviewBox.hidden = s.turn !== 'reviewing';
    const ta = $.review as HTMLTextAreaElement;
    if (s.turn === 'reviewing' && prev?.turn !== 'reviewing') {
      ta.value = s.review;
      ta.focus();
      ta.select();
      $.srStatus.textContent = s.correcting
        ? `Correcting: ${s.review}. Edit it and press Enter to say the correction.`
        : `Your signing reads: ${s.review}. Press Enter to speak it, or edit it first.`;
    }
    $.reviewLabel.textContent = s.correcting ? 'Correct what was said' : 'Check before it is spoken';
    ($.speak as HTMLButtonElement).textContent = s.correcting ? '🔊 Say the correction' : '🔊 Speak to meeting';
    $.confidence.hidden = s.confidence == null && !s.sampleText;
    $.confidence.textContent = s.sampleText
      ? 'Sample sentence: IRIS 5 recognition was not available.'
      : s.confidence != null
        ? `IRIS 5 confidence: ${Math.round(s.confidence * 100)}%`
        : '';
    if (s.confidence != null && s.confidence < 0.6) $.confidence.textContent += ' — low, please check the text.';

    // Messages
    $.message.hidden = !s.message;
    if (s.message) {
      $.message.dataset.kind = s.message.kind;
      $.message.textContent = s.message.text;
      if (s.message !== prev?.message) $.srStatus.textContent = s.message.text;
    }
    $.mode.textContent = [s.clipMode ? 'Clip mode.' : '', s.autoSlg ? 'Avatar mode: automatic.' : ''].filter(Boolean).join(' ');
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
  <section class="dt-panel" role="region" aria-label="DeafTalk">
    <div class="dt-header">
      <h2 class="dt-title">🤟 DeafTalk</h2>
      <span class="dt-badge" data-el="badge" hidden></span>
      <span class="dt-status" data-el="status" data-turn="off">Off</span>
      <button class="dt-btn dt-btn-icon" data-el="settings" type="button" aria-label="Settings">⚙</button>
      <button class="dt-btn dt-btn-icon" data-el="minimize" type="button" aria-expanded="true">Hide</button>
    </div>
    <div class="dt-body">
      <div data-el="connectRow" class="dt-actions">
        <button class="dt-btn dt-btn-primary dt-btn-sign" data-el="connect" type="button">Start DeafTalk</button>
      </div>
      <div class="dt-avatar-wrap">
        <video class="dt-avatar" data-el="avatar" muted playsinline aria-label="Signing avatar"></video>
        <div class="dt-avatar-empty" data-el="avatarEmpty">The signing avatar appears here.</div>
        <div class="dt-avatar-says" data-el="avatarSays" hidden></div>
      </div>
      <div class="dt-captions" data-el="captions" aria-label="Meeting captions"></div>
      <div class="dt-alert" data-el="alert" role="status" hidden>📣 Telling the meeting you have something to say…</div>
      <div data-el="signRow" class="dt-actions" hidden>
        <button class="dt-btn dt-btn-primary dt-btn-sign" data-el="sign" type="button" aria-keyshortcuts="Alt+S">🤟 Sign</button>
        <button class="dt-btn dt-btn-warn" data-el="cancel" type="button" hidden>Cancel</button>
      </div>
      <div class="dt-handsfree" data-el="handsFree" hidden>
        <span data-el="handsFreeText">Hands-free on: just sign toward the camera.</span>
        <button class="dt-btn dt-btn-small" data-el="pause" type="button" aria-pressed="false">Pause</button>
      </div>
      <p class="dt-speaking" data-el="speakingNow" hidden>🔊 Speaking to the meeting…</p>
      <button class="dt-btn dt-btn-alert" data-el="soundOn" type="button" hidden>🔇 Sound is blocked by the browser: click to turn it on</button>
      <div class="dt-signing" data-el="signingBox" hidden aria-label="Your signing so far"></div>
      <div class="dt-review" data-el="reviewBox" hidden>
        <label for="dt-review-text" data-el="reviewLabel">Check before it is spoken</label>
        <textarea id="dt-review-text" data-el="review" aria-describedby="dt-review-hint"></textarea>
        <p class="dt-confidence" data-el="confidence"></p>
        <p class="dt-hint" id="dt-review-hint">Enter speaks it to the meeting. Shift+Enter adds a line. Esc cancels.</p>
        <div class="dt-actions">
          <button class="dt-btn dt-btn-primary" data-el="speak" type="button">🔊 Speak to meeting</button>
          <button class="dt-btn" data-el="resign" type="button">Sign again</button>
          <button class="dt-btn dt-btn-warn" data-el="cancel2" type="button">Cancel</button>
        </div>
      </div>
      <p class="dt-message" data-el="message" hidden></p>
      <section class="dt-spoken" data-el="spokenBox" hidden aria-label="Said to the meeting">
        <h3 class="dt-spoken-title">Said to the meeting</h3>
        <ol data-el="spokenList"></ol>
      </section>
      <p class="dt-hint"><kbd>Alt</kbd>+<kbd>S</kbd> starts and finishes signing by hand. <span data-el="mode"></span></p>
      <div class="dt-visually-hidden" aria-live="polite" data-el="srCaptions"></div>
      <div class="dt-visually-hidden" aria-live="assertive" data-el="srStatus"></div>
    </div>
  </section>
</div>`;
