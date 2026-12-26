import { describe, expect, it } from 'vitest';
import { Controller, type Engine, type EngineHandlers, type Settings } from '../../shared/src/controller.ts';

function setup(settings: Partial<Settings> = {}) {
  const calls: string[] = [];
  let h!: EngineHandlers;
  const engine: Engine = {
    async start() {
      calls.push('start');
      h.onState('waiting', 1);
      h.onState('live');
    },
    async stop() {
      calls.push('stop');
    },
    slrStart: () => (calls.push('slr.start'), true),
    slrStop: () => (calls.push('slr.stop'), true),
    sign: (t) => (calls.push(`sign:${t}`), true),
    setAudio: async () => {},
  };
  const spoken: string[] = [];
  const chat: string[] = [];
  const hand: boolean[] = [];
  const c = new Controller(
    {
      createEngine: (handlers) => ((h = handlers), engine),
      mint: async () => ({ client_secret: 's8k_cs_x', expires_at: 0, ice_servers: [] }),
      getCamera: async () => null,
      meetingAudio: () => null,
      speak: async (t) => void spoken.push(t),
      raiseHand: (up) => void hand.push(up),
      postChat: (t) => void chat.push(t),
    },
    { name: 'James', announce: true, reviewBeforeSpeaking: true, handsFree: false, autoSlg: 'off', ...settings },
  );
  return { c, calls, spoken, chat, hand, emit: (e: any) => h.onEvent(e) };
}

describe('Controller sign flow', () => {
  it('connects, announces, recognises, reviews, then speaks with attribution', async () => {
    const { c, calls, spoken, chat, hand, emit } = setup();
    await c.connect();
    expect(c.snap.turn).toBe('ready');

    await c.beginSign();
    expect(calls).toContain('slr.start');
    expect(spoken).toEqual(['James is signing.']);
    expect(hand).toEqual([true]);
    expect(c.snap.turn).toBe('signing');

    emit({ type: 'slr.transcript.delta', segments: [{ id: 'a', text: 'Can we go', status: 'tentative' }] });
    expect(c.snap.signing[0].text).toBe('Can we go');

    c.endSign();
    expect(calls).toContain('slr.stop');
    emit({ type: 'slr.transcript.done', text: 'Can we go back to the last slide?', confidence: 0.94, segments: [] });
    expect(c.snap.turn).toBe('reviewing');
    expect(c.snap.review).toBe('Can we go back to the last slide?');

    c.editReview('Can we go back to the previous slide?');
    await c.submit();
    expect(spoken[1]).toBe('James, via ASL: Can we go back to the previous slide?');
    expect(chat).toEqual(['James (via ASL): Can we go back to the previous slide?']);
    expect(hand).toEqual([true, false]);
    expect(c.snap.turn).toBe('ready');
  });

  it('speaks straight away when review is turned off', async () => {
    const { c, spoken, emit } = setup({ reviewBeforeSpeaking: false, announce: false });
    await c.connect();
    await c.beginSign();
    c.endSign();
    emit({ type: 'slr.transcript.done', text: 'Yes, I agree.' });
    await Promise.resolve();
    // No announcement: Meet already shows who is speaking, so the words are said plainly.
    expect(spoken).toEqual(['Yes, I agree.']);
  });

  it('handles empty recognition without speaking', async () => {
    const { c, spoken, emit } = setup({ announce: false });
    await c.connect();
    await c.beginSign();
    c.endSign();
    emit({ type: 'slr.transcript.done', text: '' });
    expect(c.snap.turn).toBe('ready');
    expect(c.snap.message?.text).toMatch(/No signing was recognised/);
    expect(spoken).toEqual([]);
  });

  it('cancel stops recognition and lowers the hand it raised', async () => {
    const quiet = setup({ announce: false });
    await quiet.c.connect();
    await quiet.c.beginSign();
    quiet.c.cancel();
    expect(quiet.calls.filter((x) => x === 'slr.stop')).toHaveLength(1);
    expect(quiet.hand).toEqual([]); // no announcement, so no hand was raised
    expect(quiet.c.snap.turn).toBe('ready');

    const loud = setup({ announce: true });
    await loud.c.connect();
    await loud.c.beginSign();
    loud.c.cancel();
    expect(loud.hand).toEqual([true, false]);
  });

  it('hands-free: recognition started by sign activity detection opens a turn', async () => {
    const { c, calls, emit } = setup({ handsFree: true, announce: false });
    await c.connect();
    emit({ type: 'slr.transcript.delta', text: 'Hello' });
    expect(c.snap.turn).toBe('signing');
    emit({ type: 'slr.transcript.done', text: 'Hello everyone.' });
    expect(c.snap.turn).toBe('reviewing');
    expect(calls).not.toContain('slr.start');
  });
});

describe('Controller listen flow', () => {
  it('shows captions and relays finished sentences to the avatar', async () => {
    const { c, calls, emit } = setup();
    await c.connect();
    emit({ type: 'asr.transcript.delta', text: 'Okay every' });
    expect(c.snap.liveCaption).toBe('Okay every');
    emit({ type: 'asr.transcript.done', text: 'Okay everyone, let us start.' });
    expect(c.snap.captions).toEqual(['Okay everyone, let us start.']);
    expect(c.snap.liveCaption).toBe('');
    expect(calls).toContain('sign:Okay everyone, let us start.');
    emit({ type: 'slg.render.started', text: 'Okay everyone, let us start.' });
    expect(c.snap.avatarText).toBe('Okay everyone, let us start.');
    emit({ type: 'slg.render.done' });
    expect(c.snap.avatarText).toBe('');
  });

  it('reports the waiting room and session end', async () => {
    const { c } = setup();
    const turns: string[] = [];
    c.subscribe((s) => turns.push(s.turn));
    await c.connect();
    expect(turns).toContain('waiting');
    await c.disconnect();
    expect(c.snap.turn).toBe('off');
  });
});

describe('Controller hands-free (sign activity detection, no review)', () => {
  const hf = { handsFree: true, reviewBeforeSpeaking: false, announce: false } as const;
  const tick = () => new Promise((r) => setTimeout(r, 0));

  it('speaks a sentence plainly with no keys, no announcement and no hand', async () => {
    const { c, calls, spoken, chat, hand, emit } = setup(hf);
    await c.connect();
    expect(c.snap.handsFree).toBe(true);
    emit({ type: 'sign_activity_detection.activity', state: 'signing' });
    expect(c.snap.turn).toBe('signing');
    expect(c.snap.signerActive).toBe(true);
    emit({ type: 'slr.transcript.delta', segments: [{ text: 'Can we', status: 'tentative' }] });
    emit({ type: 'sign_activity_detection.activity', state: 'idle' });
    emit({ type: 'slr.transcript.done', text: 'Can we go back to the last slide?', confidence: 0.92 });
    expect(c.snap.turn).toBe('ready'); // listening again straight away
    await tick();
    expect(spoken).toEqual(['Can we go back to the last slide?']);
    expect(chat).toEqual(['James (via ASL): Can we go back to the last slide?']);
    expect(hand).toEqual([]);
    expect(calls).not.toContain('slr.start'); // autotrigger, not us
    expect(c.snap.spoken.map((l) => l.text)).toEqual(['Can we go back to the last slide?']);
  });

  it('speak while signing: locked words go out in chunks, the rest at the end, one chat line', async () => {
    const { c, spoken, chat, emit } = setup({ ...hf, speakWhileSigning: true });
    await c.connect();
    emit({ type: 'sign_activity_detection.activity', state: 'signing' });
    emit({ type: 'slr.transcript.delta', segments: [{ text: 'I think we', status: 'final' }, { text: 'should', status: 'tentative' }] });
    await tick();
    expect(spoken).toEqual([]); // 3 words: wait for more
    emit({ type: 'slr.transcript.delta', segments: [{ text: 'I think we', status: 'final' }, { text: 'should move', status: 'final' }, { text: 'the', status: 'tentative' }] });
    await tick();
    expect(spoken).toEqual(['I think we should move']);
    expect(chat).toEqual([]);
    expect(c.snap.turn).toBe('signing');
    emit({ type: 'slr.transcript.done', text: 'I think we should move the launch to Friday.', confidence: 0.9 });
    await tick();
    expect(spoken).toEqual(['I think we should move', 'the launch to Friday.']);
    expect(chat).toEqual(['James (via ASL): I think we should move the launch to Friday.']);
    expect(c.snap.spoken.map((l) => l.text)).toEqual(['I think we should move the launch to Friday.']);
    expect(c.snap.turn).toBe('ready');
  });

  it('speak while signing is off by default, when review is on, and when the setting is off', async () => {
    for (const s of [{ ...hf, speakWhileSigning: true, reviewBeforeSpeaking: true }, { ...hf, speakWhileSigning: false }, hf]) {
      const { c, spoken, emit } = setup(s);
      await c.connect();
      emit({ type: 'sign_activity_detection.activity', state: 'signing' });
      emit({ type: 'slr.transcript.delta', segments: [{ text: 'I think we should move', status: 'final' }] });
      await tick();
      expect(spoken).toEqual([]);
    }
  });

  it('an unsure sentence does not block the signer: signing again replaces it', async () => {
    const { c, spoken, emit } = setup(hf);
    await c.connect();
    emit({ type: 'sign_activity_detection.activity', state: 'signing' });
    emit({ type: 'sign_activity_detection.activity', state: 'idle' });
    emit({ type: 'slr.transcript.done', text: 'Can I ask you a question?', confidence: 0.45 });
    expect(c.snap.turn).toBe('reviewing'); // held: IRIS 5 was unsure
    emit({ type: 'sign_activity_detection.activity', state: 'signing' });
    expect(c.snap.turn).toBe('signing');
    expect(c.snap.review).toBe('');
    expect(c.snap.message?.text).toMatch(/Not spoken: “Can I ask you a question\?”/);
    emit({ type: 'sign_activity_detection.activity', state: 'idle' });
    emit({ type: 'slr.transcript.done', text: 'Can we go back to the last slide?', confidence: 0.97 });
    await tick();
    expect(spoken).toEqual(['Can we go back to the last slide?']);
    expect(c.snap.turn).toBe('ready');
  });

  it('a sentence the signer asked to check, or a correction, still waits when they sign again', async () => {
    for (const s of [{ ...hf, reviewBeforeSpeaking: true }, hf]) {
      const { c, emit } = setup(s);
      await c.connect();
      if (s.reviewBeforeSpeaking) {
        emit({ type: 'sign_activity_detection.activity', state: 'signing' });
        emit({ type: 'slr.transcript.done', text: 'Hello there.', confidence: 0.95 });
      } else {
        emit({ type: 'sign_activity_detection.activity', state: 'signing' });
        emit({ type: 'slr.transcript.done', text: 'Hello there.', confidence: 0.95 });
        await tick();
        c.correct(c.snap.spoken[0].id);
      }
      expect(c.snap.turn).toBe('reviewing');
      emit({ type: 'sign_activity_detection.activity', state: 'idle' });
      emit({ type: 'sign_activity_detection.activity', state: 'signing' });
      emit({ type: 'slr.transcript.delta', segments: [{ text: 'More', status: 'tentative' }] });
      expect(c.snap.turn).toBe('reviewing');
      expect(c.snap.review).toBe('Hello there.');
    }
  });

  it('queues back-to-back sentences and speaks them in order', async () => {
    let release!: () => void;
    const { c, spoken, emit } = setup(hf);
    await c.connect();
    // Hold the first sentence "on air" until we release it.
    const order: string[] = [];
    (c as any).p.speak = (t: string) => {
      order.push(t);
      return order.length === 1 ? new Promise<void>((r) => (release = r)) : Promise.resolve();
    };
    emit({ type: 'slr.transcript.done', text: 'First sentence.', confidence: 0.9 });
    emit({ type: 'slr.transcript.done', text: 'Second sentence.', confidence: 0.9 });
    await tick();
    expect(order).toEqual(['First sentence.']);
    expect(c.snap.speaking).toBe(true);
    release();
    await tick();
    await tick();
    expect(order).toEqual(['First sentence.', 'Second sentence.']);
    expect(c.snap.speaking).toBe(false);
    void spoken;
  });

  it('holds an unsure sentence for the signer instead of speaking it', async () => {
    const { c, spoken, emit } = setup(hf);
    await c.connect();
    emit({ type: 'slr.transcript.done', text: 'This is the last slide.', confidence: 0.58 });
    expect(c.snap.turn).toBe('reviewing');
    expect(c.snap.message?.text).toMatch(/unsure/);
    await tick();
    expect(spoken).toEqual([]);
    await c.submit('Can we go back to the last slide?');
    expect(spoken).toEqual(['Can we go back to the last slide?']);
  });

  it('Correct re-opens a spoken line and says the correction', async () => {
    const { c, spoken, chat, emit } = setup(hf);
    await c.connect();
    emit({ type: 'slr.transcript.done', text: 'Revenue is up two percent.', confidence: 0.9 });
    await tick();
    c.correct(c.snap.spoken[0].id);
    expect(c.snap.turn).toBe('reviewing');
    expect(c.snap.correcting).toBe(true);
    await c.submit('Revenue is up twelve percent.');
    expect(spoken[1]).toBe('Correction: Revenue is up twelve percent.');
    expect(chat[1]).toBe('James (via ASL, correction): Revenue is up twelve percent.');
  });

  it('with announce on: one announcement per turn, and the first line carries the name', async () => {
    let t = 1_000_000;
    const { c, spoken, hand, emit } = setup({ ...hf, announce: true });
    (c as any).now = () => t;
    await c.connect();
    emit({ type: 'sign_activity_detection.activity', state: 'signing' });
    await new Promise((r) => setTimeout(r, 330)); // announced once signing has gone on for a moment
    emit({ type: 'slr.transcript.done', text: 'Quick question.', confidence: 0.9 });
    await tick();
    emit({ type: 'sign_activity_detection.activity', state: 'signing' });
    emit({ type: 'slr.transcript.done', text: 'About the budget.', confidence: 0.9 });
    await tick();
    await tick();
    expect(spoken).toEqual(['James is signing.', 'James, via ASL: Quick question.', 'About the budget.']);
    expect(hand).toEqual([true]);
    t += 31_000; // a new turn later on is announced again
    emit({ type: 'sign_activity_detection.activity', state: 'signing' });
    await new Promise((r) => setTimeout(r, 330)); // announced once signing has gone on for a moment
    expect(spoken.at(-1)).toBe('James is signing.');
  });

  it('pausing takes the camera away from the session; clip mode turns hands-free off', async () => {
    const { c, emit } = setup(hf);
    const videos: unknown[] = [];
    (c as any).engine.setVideo = async (v: unknown) => void videos.push(v);
    await c.connect();
    await c.togglePause();
    expect(videos).toEqual([null]);
    emit({ type: 'sign_activity_detection.activity', state: 'signing' });
    expect(c.snap.turn).toBe('ready'); // paused: ignored
    await c.togglePause();
    expect(c.snap.paused).toBe(false);
    emit({ type: 'firsthand.fallback', reason: 'blocked' });
    expect(c.snap.handsFree).toBe(false);
    emit({ type: 'sign_activity_detection.activity', state: 'signing' });
    expect(c.snap.turn).toBe('ready');
  });
});

describe('Controller sound', () => {
  const hf = { handsFree: true, reviewBeforeSpeaking: false, announce: false } as const;
  const tick = () => new Promise((r) => setTimeout(r, 0));

  it('waits for the "turn sound on" click when the browser blocks audio, then speaks', async () => {
    const { c, spoken, emit } = setup(hf);
    let state = 'suspended';
    let unlocked = 0;
    (c as any).p.audioState = () => state;
    (c as any).p.unlockAudio = () => {
      unlocked++;
      state = 'running';
    };
    await c.connect();
    emit({ type: 'slr.transcript.done', text: 'Hello everyone.', confidence: 0.9 });
    await tick();
    expect(c.snap.soundBlocked).toBe(true);
    expect(spoken).toEqual([]);
    c.enableSound();
    await new Promise((r) => setTimeout(r, 80));
    expect(unlocked).toBe(1);
    expect(c.snap.soundBlocked).toBe(false);
    expect(spoken).toEqual(['Hello everyone.']);
  });

  it('reports a failure instead of "Spoken" when no audio path works', async () => {
    const { c, emit } = setup(hf);
    (c as any).p.speak = async () => {
      throw new Error('no audio');
    };
    await c.connect();
    emit({ type: 'slr.transcript.done', text: 'Hello everyone.', confidence: 0.9 });
    await tick();
    await tick();
    expect(c.snap.message?.kind).toBe('error');
    expect(c.snap.message?.text).toMatch(/Could not speak/);
    expect(c.snap.spoken).toEqual([]);
  });
});

describe('Controller hearing the meeting (tab audio)', () => {
  function withCapture(capture: () => Promise<MediaStreamTrack>) {
    let h!: EngineHandlers;
    const audio: Array<MediaStreamTrack | null> = [];
    let current: MediaStreamTrack | null = null;
    const engine: Engine = {
      async start(o) {
        audio.push(o.audioTrack ?? null);
        h.onState('live');
      },
      async stop() {},
      slrStart: () => true,
      slrStop: () => true,
      sign: () => true,
      setAudio: async (t) => void audio.push(t),
    };
    const c = new Controller(
      {
        createEngine: (handlers) => ((h = handlers), engine),
        mint: async () => ({ client_secret: 's8k_cs_x', expires_at: 0, ice_servers: [] }),
        getCamera: async () => null,
        meetingAudio: () => current,
        captureMeetingAudio: async () => (current = await capture()),
        speak: async () => {},
      },
      { name: 'James', announce: false, reviewBeforeSpeaking: false, handsFree: true, autoSlg: 'off' },
    );
    return { c, audio };
  }
  const fakeTrack = () => {
    const t = new EventTarget() as unknown as MediaStreamTrack;
    return t;
  };

  it('the Start button asks for the tab sound once, then starts; off stops the share', async () => {
    const track = fakeTrack();
    let asked = 0;
    const { c } = withCapture(async () => (asked++, track));
    let stopped = 0;
    (c as any).p.stopMeetingAudio = () => stopped++;
    await Promise.all([c.start(), c.start()]); // a double click
    expect(asked).toBe(1);
    expect(c.snap).toMatchObject({ turn: 'ready', hearingMeeting: true });
    await c.disconnect(); // e.g. paused for being idle: the share is still there
    await c.start();
    expect(asked).toBe(1);
    await c.turnOff();
    expect(stopped).toBe(1);
    expect(c.snap).toMatchObject({ turn: 'off', hearingMeeting: false });
  });

  it('Start still works when the share is declined, and never asks before consent or in sample mode', async () => {
    let asked = 0;
    const { c } = withCapture(async () => {
      asked++;
      throw new Error('NotAllowedError');
    });
    c.settings.consented = false;
    await c.start();
    expect(asked).toBe(0);
    expect(c.snap.askConsent).toBe(true);
    await c.answerConsent(true);
    expect(asked).toBe(1);
    expect(c.snap).toMatchObject({ turn: 'ready', hearingMeeting: false });
    await c.turnOff();
    (c as any).p.wantsMeetingAudio = () => false;
    await c.start();
    expect(asked).toBe(1);
    expect(c.snap.turn).toBe('ready');
  });

  it('turning off releases the camera', async () => {
    const { c } = withCapture(async () => fakeTrack());
    let stopped = 0;
    (c as any).p.getCamera = async () => ({ stop: () => stopped++ });
    await c.start();
    await c.turnOff();
    expect(stopped).toBe(1);
  });

  it('a toolbar-icon start does not ask for a tab share; the button hands tab audio to the session', async () => {
    const track = fakeTrack();
    let asked = 0;
    const { c, audio } = withCapture(async () => (asked++, track));
    expect(c.snap.canHearMeeting).toBe(true);
    await c.connect();
    expect(asked).toBe(0);
    expect(c.snap.turn).toBe('ready');
    await c.hearMeeting();
    expect(c.snap.hearingMeeting).toBe(true);
    expect(audio.at(-1)).toBe(track);
  });

  it('declining keeps the session running and explains how to turn hearing on', async () => {
    const { c } = withCapture(async () => {
      throw new Error('NotAllowedError');
    });
    await c.connect();
    await c.hearMeeting();
    expect(c.snap.turn).toBe('ready');
    expect(c.snap.hearingMeeting).toBe(false);
    expect(c.snap.message?.text).toMatch(/Tab sound was not shared/);
  });

  it('when the user stops sharing, hearing turns off and the session goes back to its own capture', async () => {
    const track = fakeTrack();
    const { c } = withCapture(async () => track);
    await c.connect();
    await c.hearMeeting();
    (track as unknown as EventTarget).dispatchEvent(new Event('ended'));
    expect(c.snap.hearingMeeting).toBe(false);
  });
});

describe('Controller session limits (cost and live-slot protection)', () => {
  function limited() {
    let t = 0;
    let h!: EngineHandlers;
    let stopped = 0;
    const engine: Engine = {
      async start() {
        h.onState('live');
      },
      async stop() {
        stopped++;
      },
      slrStart: () => true,
      slrStop: () => true,
      sign: () => true,
      setAudio: async () => {},
    };
    const c = new Controller(
      {
        createEngine: (handlers) => ((h = handlers), engine),
        mint: async () => ({ client_secret: 's8k_cs_x', expires_at: 0, ice_servers: [] }),
        getCamera: async () => null,
        meetingAudio: () => null,
        speak: async () => {},
      },
      { name: 'James', announce: false, reviewBeforeSpeaking: false, handsFree: true, autoSlg: 'off' },
      { now: () => t, idleMs: 600_000, maxMs: 3_600_000 },
    );
    return { c, emit: (e: any) => h.onEvent(e), at: (ms: number) => (t = ms), stopped: () => stopped };
  }

  it('closes a session after 10 minutes with no signing or speech, and says how to continue', async () => {
    const { c, at, stopped } = limited();
    await c.connect();
    at(599_000);
    await c.checkLimits();
    expect(c.snap.turn).toBe('ready');
    at(600_000);
    await c.checkLimits();
    expect(stopped()).toBe(1);
    expect(c.snap.turn).toBe('off');
    expect(c.snap.message?.text).toMatch(/no signing or speech/);
  });

  it('meeting speech and signing keep it alive; it still closes at the maximum length', async () => {
    const { c, emit, at, stopped } = limited();
    await c.connect();
    for (let m = 5; m < 60; m += 5) {
      at(m * 60_000);
      emit({ type: 'asr.transcript.done', text: 'Still talking.' });
      await c.checkLimits();
    }
    expect(stopped()).toBe(0);
    at(3_600_000);
    await c.checkLimits();
    expect(stopped()).toBe(1);
  });
});

describe('Controller: consent and clip mode', () => {
  it('asks before first use: nothing starts until the user agrees', async () => {
    const { c, calls } = setup({ consented: false });
    let saved = 0;
    (c as any).p.saveConsent = () => saved++;
    await c.connect();
    expect(c.snap.askConsent).toBe(true);
    expect(calls).toEqual([]);
    await c.answerConsent(false);
    expect(c.snap.turn).toBe('off');
    expect(saved).toBe(0);
    await c.connect();
    await c.answerConsent(true);
    expect(saved).toBe(1);
    expect(c.snap.turn).toBe('ready');
  });

  it('keeps the clip-mode explanation on screen once the clip session is ready', async () => {
    const { c, emit } = setup();
    emit({ type: 'firsthand.fallback', reason: 'blocked' });
    (c as any).onSessionState('live');
    expect(c.snap.message?.text).toMatch(/Backup mode/);
  });

  it('a new start leaves clip mode', async () => {
    const { c, emit } = setup();
    emit({ type: 'firsthand.fallback', reason: 'blocked' });
    await c.connect();
    expect(c.snap.clipMode).toBe(false);
  });
});

describe('Controller: stop window, meaning check, announcement, notice', () => {
  const hf = { handsFree: true, reviewBeforeSpeaking: false, announce: false } as const;
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const done = (text: string) => ({ type: 'slr.transcript.done', text, confidence: 0.95 });
  const delta = (text: string) => ({ type: 'slr.transcript.delta', segments: [{ text, status: 'tentative' }] });

  it('shows a sentence before speaking it; a stopped one reaches neither voice nor chat', async () => {
    const { c, spoken, chat, emit } = setup({ ...hf, stopWindowMs: 40 });
    await c.connect();
    emit(done('Wrong sentence.'));
    emit(done('Right sentence.'));
    await wait(5);
    expect(c.snap.pending).toBe('Wrong sentence.');
    expect(spoken).toEqual([]);
    c.stopPending();
    expect(c.snap.pending).toBe('Right sentence.');
    await wait(120);
    expect(spoken).toEqual(['Right sentence.']);
    expect(chat).toEqual(['James (via ASL): Right sentence.']);
    expect(c.snap.pending).toBe('');
  });

  it('checked text is spoken with no second wait, and turning off drops what was waiting', async () => {
    const { c, spoken, emit } = setup({ ...hf, stopWindowMs: 60_000 });
    await c.connect();
    (c as any).set({ turn: 'reviewing', review: 'Checked.' });
    await c.submit('Checked.');
    expect(spoken).toEqual(['Checked.']);
    emit(done('Too late.'));
    await wait(5);
    await c.disconnect();
    await wait(5);
    expect(c.snap.pending).toBe('');
    expect(spoken).toEqual(['Checked.']);
  });

  it('never holds speech past 1.7 s after the signer stopped, unless they chose a longer window', () => {
    let t = 1_000_000;
    const { c } = setup({ ...hf, stopWindowMs: 1500 });
    (c as any).now = () => t;
    (c as any).stoppedAt = t - 400; // the text took 0.4 s
    expect((c as any).stopWindow('Yes.')).toBe(1300);
    t += 3000; // the text came late: speak at once
    expect((c as any).stopWindow('Yes.')).toBe(0);
    c.settings.stopWindowMs = 3000;
    expect((c as any).stopWindow('Yes.')).toBe(3000);
  });

  it('fetches the voice from the draft as soon as the signer stops', async () => {
    const { c, emit } = setup(hf);
    const fetched: string[] = [];
    (c as any).p.prefetch = (x: string) => fetched.push(x);
    await c.connect();
    emit({ type: 'sign_activity_detection.activity', state: 'signing' });
    emit(delta('Thank you.'));
    emit({ type: 'sign_activity_detection.activity', state: 'idle' });
    expect(fetched).toEqual(['Thank you.']);
  });

  it('gives longer sentences more time, up to a limit', () => {
    const { c } = setup({ ...hf, stopWindowMs: 1500 });
    expect((c as any).stopWindow('Yes.')).toBe(1500);
    expect((c as any).stopWindow('one two three four five six seven eight')).toBe(1800);
    expect((c as any).stopWindow('word '.repeat(60).trim())).toBe(3000);
  });

  it('holds a confident sentence when the preview had a "not" and the final text lost it', async () => {
    const { c, spoken, emit } = setup(hf);
    await c.connect();
    emit(delta("We don't need to change the date"));
    emit(done('We need to change the date.'));
    await wait(5);
    expect(c.snap.turn).toBe('reviewing');
    expect(c.snap.message?.text).toContain("We don't need to change the date");
    expect(spoken).toEqual([]);
    // The next sentence is judged on its own preview.
    c.cancel();
    emit(delta('Thank you'));
    emit(done('Thank you.'));
    await wait(5);
    expect(spoken).toEqual(['Thank you.']);
  });

  it('says "James is signing" once per turn, only for signing that goes on, and before the words', async () => {
    const { c, spoken, hand, emit } = setup({ ...hf, sayImSigning: true });
    await c.connect();
    emit({ type: 'sign_activity_detection.activity', state: 'signing' });
    emit({ type: 'sign_activity_detection.activity', state: 'idle' });
    await wait(330);
    expect(spoken).toEqual([]); // a stray movement
    c.cancel();
    emit({ type: 'sign_activity_detection.activity', state: 'signing' });
    await wait(330);
    emit(done('Quick question.'));
    emit({ type: 'sign_activity_detection.activity', state: 'idle' });
    await wait(5);
    emit({ type: 'sign_activity_detection.activity', state: 'signing' });
    await wait(330);
    emit(done('About the budget.'));
    await wait(5);
    expect(spoken).toEqual(['James is signing.', 'Quick question.', 'About the budget.']);
    expect(hand).toEqual([]);
  });

  it('never talks over the announcement', async () => {
    const { c, emit } = setup({ ...hf, sayImSigning: true });
    const log: string[] = [];
    (c as any).p.speak = async (t: string) => {
      log.push(`start ${t}`);
      await wait(60);
      log.push(`end ${t}`);
    };
    await c.connect();
    emit({ type: 'sign_activity_detection.activity', state: 'signing' });
    await wait(320);
    emit(done('Yes.'));
    await wait(200);
    expect(log).toEqual(['start James is signing.', 'end James is signing.', 'start Yes.', 'end Yes.']);
  });

  it('an announcement that never ends does not silence the signer', async () => {
    const { c, emit } = setup({ ...hf, sayImSigning: true });
    const log: string[] = [];
    (c as any).p.speak = (t: string) => (log.push(t), t.endsWith('is signing.') ? new Promise<void>(() => {}) : Promise.resolve());
    await c.connect();
    emit({ type: 'sign_activity_detection.activity', state: 'signing' });
    await wait(330);
    emit(done('Yes.'));
    await wait(2100);
    expect(log).toEqual(['James is signing.', 'Yes.']);
  });

  it('tells the meeting once per call, and says so when the chat failed', async () => {
    const { c, chat } = setup({ ...hf, tellMeeting: true });
    await c.connect();
    await c.disconnect();
    await c.connect();
    expect(chat.filter((l) => l.includes('using Firsthand'))).toHaveLength(1);
    expect(chat[0]).toMatch(/AI.*Sign-Speak/);
    const bad = setup({ ...hf, tellMeeting: true });
    (bad.c as any).p.postChat = async () => false;
    await bad.c.connect();
    await wait(5);
    expect(bad.c.snap.message?.text).toMatch(/could not post its notice/);
  });
});
