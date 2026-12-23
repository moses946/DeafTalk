/**
 * Offscreen document: hears the Meet tab through chrome.tabCapture (as the Signvrse meeting
 * capture extension does), and streams it to Firsthand in that tab as 16 kHz PCM.
 *
 *  - tabCapture mutes the tab's own output, so this document plays the sound back to the
 *    speakers. It is a separate document, so its playback is not captured again.
 *  - The sound reaches the Meet tab as plain samples (via the service worker), where it is
 *    rebuilt into a local audio track for Sign-Speak. A WebRTC hop is avoided on purpose:
 *    remote WebRTC audio in Meet's page came out silent in testing.
 */
const OUT_RATE = 16_000;
const CHUNK = 4096;

let stream: MediaStream | null = null;
let ctx: AudioContext | null = null;
let seq = 0;

function stop() {
  stream?.getTracks().forEach((t) => t.stop());
  stream = null;
  void ctx?.close().catch(() => {});
  ctx = null;
}

/** Linear resampling to 16 kHz, then 16-bit PCM, base64 for the trip through extension messaging. */
function encode(input: Float32Array, inRate: number): string {
  const ratio = inRate / OUT_RATE;
  const n = Math.floor(input.length / ratio);
  const out = new Int16Array(n);
  for (let i = 0; i < n; i++) {
    const x = i * ratio;
    const i0 = Math.floor(x);
    const i1 = Math.min(i0 + 1, input.length - 1);
    const v = input[i0] + (input[i1] - input[i0]) * (x - i0);
    out[i] = Math.max(-1, Math.min(1, v)) * 0x7fff;
  }
  const bytes = new Uint8Array(out.buffer);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

async function start(streamId: string) {
  stop();
  // Raw constraints: echo cancellation and noise suppression would scrub the speech we want.
  stream = await navigator.mediaDevices.getUserMedia({
    audio: { mandatory: { chromeMediaSource: 'tab', chromeMediaSourceId: streamId } },
    video: false,
  } as unknown as MediaStreamConstraints);
  ctx = new AudioContext({ latencyHint: 'interactive' });
  const source = ctx.createMediaStreamSource(stream);
  // 1. The user keeps hearing the meeting.
  source.connect(ctx.destination);
  // 2. A copy, as samples, for Firsthand in the tab.
  const tap = ctx.createScriptProcessor(CHUNK, 1, 1);
  const rate = ctx.sampleRate;
  tap.onaudioprocess = (e) => {
    const pcm = encode(e.inputBuffer.getChannelData(0), rate);
    void chrome.runtime.sendMessage({ kind: 'tab-audio-pcm', pcm, rate: OUT_RATE, seq: seq++ }).catch(() => {});
  };
  const silent = ctx.createGain();
  silent.gain.value = 0;
  source.connect(tap);
  tap.connect(silent).connect(ctx.destination); // a ScriptProcessor only runs while connected
  stream.getAudioTracks()[0]?.addEventListener('ended', () => {
    stop();
    void chrome.runtime.sendMessage({ kind: 'tab-audio-ended' }).catch(() => {});
  });
}

chrome.runtime.onMessage.addListener((m, _sender, reply) => {
  if (m?.target !== 'offscreen') return;
  if (m.kind === 'start') {
    start(m.streamId).then(
      () => reply({ ok: true }),
      (e) => reply({ ok: false, error: e instanceof Error ? e.message : String(e) }),
    );
    return true;
  }
  if (m.kind === 'stop') {
    stop();
    reply({ ok: true });
  }
});

void chrome.runtime.sendMessage({ kind: 'offscreen-ready' }).catch(() => {});
