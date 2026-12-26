/**
 * Audio plumbing.
 *
 * MicMixer: the microphone track Meet sends = real mic + Firsthand's speech. Meet gets a
 * clone of the mixed track per getUserMedia call, so stopping one never breaks the mixer.
 *
 * RemoteAudioCollector: mixes every remote participant's audio into one track, which goes
 * to Sign-Speak's speech recognition for captions and the avatar.
 */

/** Silence before each clip: speech that starts on the first sample loses its first sound, most of all through a microphone Meet has only just opened. */
const LEAD_IN_S = 0.12;

export class MicMixer {
  readonly ctx: AudioContext;
  private dest: MediaStreamAudioDestinationNode;
  private micGain: GainNode;
  private speechGain: GainNode;
  private micSource: MediaStreamAudioSourceNode | null = null;
  private monitor: GainNode;
  private meter: AnalyserNode;
  private meterBuf: Float32Array<ArrayBuffer>;

  constructor(ctx?: AudioContext) {
    this.ctx = ctx ?? new AudioContext();
    this.dest = this.ctx.createMediaStreamDestination();
    this.micGain = this.ctx.createGain();
    this.speechGain = this.ctx.createGain();
    this.monitor = this.ctx.createGain();
    this.monitor.gain.value = 0;
    this.micGain.connect(this.dest);
    this.speechGain.connect(this.dest);
    this.speechGain.connect(this.monitor);
    this.monitor.connect(this.ctx.destination);
    this.meter = this.ctx.createAnalyser();
    this.meter.fftSize = 1024;
    this.meterBuf = new Float32Array(this.meter.fftSize);
    this.speechGain.connect(this.meter);
  }

  /**
   * Call synchronously inside a click/keypress: browsers only let audio start from a user
   * gesture. Resumes the context and plays one silent sample, which unlocks it for good.
   */
  unlock(): void {
    void this.ctx.resume().catch(() => {});
    try {
      const b = this.ctx.createBuffer(1, 1, this.ctx.sampleRate);
      const src = this.ctx.createBufferSource();
      src.buffer = b;
      src.connect(this.ctx.destination);
      src.start();
    } catch {
      /* ignore */
    }
  }

  get state(): AudioContextState {
    return this.ctx.state;
  }

  /** Current RMS level of Firsthand's own speech (0..1), for tests and a speaking indicator. */
  speechLevel(): number {
    this.meter.getFloatTimeDomainData(this.meterBuf);
    let s = 0;
    for (const v of this.meterBuf) s += v * v;
    return Math.sqrt(s / this.meterBuf.length);
  }

  /** Feed a real microphone stream into the mix (replaces the previous one). */
  attachMic(stream: MediaStream) {
    const track = stream.getAudioTracks()[0];
    if (!track) return;
    this.micSource?.disconnect();
    this.micSource = this.ctx.createMediaStreamSource(new MediaStream([track]));
    this.micSource.connect(this.micGain);
  }

  /** Whether the Deaf user's own room sound is sent too (off by default: many prefer silence). */
  setMicEnabled(on: boolean) {
    this.micGain.gain.value = on ? 1 : 0;
  }

  /** Also play Firsthand's speech on this computer's speakers (used by the web demo). */
  setMonitor(on: boolean) {
    this.monitor.gain.value = on ? 1 : 0;
  }

  /** A new output track for one consumer. */
  outputTrack(): MediaStreamTrack {
    return this.dest.stream.getAudioTracks()[0].clone();
  }

  get mixedStream(): MediaStream {
    return this.dest.stream;
  }

  /** Play encoded audio (MP3) into the mix. Resolves when it has finished playing. */
  async play(encoded: ArrayBuffer, { gain = 1, onStart }: { gain?: number; onStart?: () => void } = {}): Promise<void> {
    if (this.ctx.state === 'suspended') await this.ctx.resume().catch(() => {});
    const buffer = await this.ctx.decodeAudioData(encoded.slice(0));
    onStart?.();
    await this.playBuffer(buffer, gain);
  }

  /** A short two-tone chime, so hearing people notice before the words start. */
  async chime() {
    if (this.ctx.state === 'suspended') await this.ctx.resume().catch(() => {});
    const t = this.ctx.currentTime;
    for (const [i, f] of [659.25, 880].entries()) {
      const o = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      o.frequency.value = f;
      g.gain.setValueAtTime(0, t + i * 0.18);
      g.gain.linearRampToValueAtTime(0.25, t + i * 0.18 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.001, t + i * 0.18 + 0.3);
      o.connect(g).connect(this.speechGain);
      o.start(t + i * 0.18);
      o.stop(t + i * 0.18 + 0.32);
    }
    await new Promise((r) => setTimeout(r, 520));
  }

  private playBuffer(buffer: AudioBuffer, gain: number): Promise<void> {
    return new Promise((resolve) => {
      const src = this.ctx.createBufferSource();
      const g = this.ctx.createGain();
      g.gain.value = gain;
      src.buffer = buffer;
      src.connect(g).connect(this.speechGain);
      src.onended = () => resolve();
      src.start(this.ctx.currentTime + LEAD_IN_S);
    });
  }
}

/**
 * The meeting's sound, collected from Meet's own peer connections (no tab share needed).
 *
 * This follows the Signvrse meeting interpreter, which shipped the same capture: a dedicated
 * AudioContext made when the first track arrives, each remote track wired straight into one
 * MediaStreamDestination, resumed on the user's clicks. No media element sinks: an earlier
 * version also attached every track to a muted <audio>, and the mix came out silent in Meet.
 */
export class RemoteAudioCollector {
  private _ctx: AudioContext | null = null;
  private dest: MediaStreamAudioDestinationNode | null = null;
  private meter: AnalyserNode | null = null;
  private sources = new Map<string, MediaStreamAudioSourceNode>();
  onChange?: (track: MediaStreamTrack | null) => void;

  private ensure() {
    if (!this._ctx) {
      this._ctx = new AudioContext();
      this.dest = this._ctx.createMediaStreamDestination();
      this.meter = this._ctx.createAnalyser();
    }
    return { ctx: this._ctx, dest: this.dest!, meter: this.meter! };
  }

  get ctx(): AudioContext {
    return this.ensure().ctx;
  }

  add(track: MediaStreamTrack) {
    if (track.kind !== 'audio' || this.sources.has(track.id)) return;
    const { ctx, dest, meter } = this.ensure();
    try {
      const node = ctx.createMediaStreamSource(new MediaStream([track]));
      node.connect(dest);
      node.connect(meter);
      this.sources.set(track.id, node);
    } catch {
      return; // the track ended before we could wire it
    }
    track.addEventListener('ended', () => this.remove(track.id));
    this.onChange?.(this.track);
  }

  /** Resume the context; call from a click or key press (autoplay rules). */
  resume() {
    if (this._ctx && this._ctx.state !== 'running') void this._ctx.resume().catch(() => {});
  }

  /** Current peak level of the meeting's sound, 0..1 (for diagnostics). */
  level(): number {
    if (!this.meter) return 0;
    const buf = new Float32Array(this.meter.fftSize);
    this.meter.getFloatTimeDomainData(buf);
    let p = 0;
    for (const v of buf) p = Math.max(p, Math.abs(v));
    return p;
  }

  remove(id: string) {
    this.sources.get(id)?.disconnect();
    this.sources.delete(id);
  }

  get count() {
    return this.sources.size;
  }

  get track(): MediaStreamTrack {
    return this.ensure().dest.stream.getAudioTracks()[0];
  }
}

/**
 * A live audio track built from PCM chunks (the meeting's sound sent over from the offscreen
 * tab capture). Chunks are scheduled back to back into a MediaStreamDestination: the result is
 * a local track, which Sign-Speak's sender takes like any microphone.
 */
export class PcmTrack {
  private ctx = new AudioContext();
  private dest = this.ctx.createMediaStreamDestination();
  private next = 0;

  get track(): MediaStreamTrack {
    return this.dest.stream.getAudioTracks()[0];
  }

  resume() {
    if (this.ctx.state !== 'running') void this.ctx.resume().catch(() => {});
  }

  /** 16-bit mono samples at `rate`. */
  push(samples: Int16Array, rate: number) {
    if (!samples.length) return;
    this.resume();
    const buf = this.ctx.createBuffer(1, samples.length, rate);
    const ch = buf.getChannelData(0);
    for (let i = 0; i < samples.length; i++) ch[i] = samples[i] / 0x8000;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.connect(this.dest);
    const now = this.ctx.currentTime;
    // A small cushion against jitter; if we fall behind by more than a second, catch up.
    if (this.next < now + 0.02 || this.next > now + 1) this.next = now + 0.06;
    src.start(this.next);
    this.next += buf.duration;
  }
}
