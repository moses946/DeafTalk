/**
 * Audio plumbing.
 *
 * MicMixer: the microphone track Meet sends = real mic + DeafTalk's speech. Meet gets a
 * clone of the mixed track per getUserMedia call, so stopping one never breaks the mixer.
 *
 * RemoteAudioCollector: mixes every remote participant's audio into one track, which goes
 * to Sign-Speak's speech recognition for captions and the avatar.
 */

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

  /** Current RMS level of DeafTalk's own speech (0..1), for tests and a speaking indicator. */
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

  /** Also play DeafTalk's speech on this computer's speakers (used by the web demo). */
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
  async play(encoded: ArrayBuffer, { gain = 1 }: { gain?: number } = {}): Promise<void> {
    if (this.ctx.state === 'suspended') await this.ctx.resume().catch(() => {});
    const buffer = await this.ctx.decodeAudioData(encoded.slice(0));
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
      src.start();
    });
  }
}

export class RemoteAudioCollector {
  readonly ctx: AudioContext;
  private dest: MediaStreamAudioDestinationNode;
  private sources = new Map<string, { node: MediaStreamAudioSourceNode; sink: HTMLAudioElement }>();
  onChange?: (track: MediaStreamTrack | null) => void;

  constructor(ctx?: AudioContext) {
    this.ctx = ctx ?? new AudioContext();
    this.dest = this.ctx.createMediaStreamDestination();
  }

  add(track: MediaStreamTrack) {
    if (track.kind !== 'audio' || this.sources.has(track.id)) return;
    const stream = new MediaStream([track]);
    // Chrome only feeds remote WebRTC audio into Web Audio if it is also attached to a media element.
    const sink = new Audio();
    sink.muted = true;
    sink.srcObject = stream;
    sink.play().catch(() => {});
    const node = this.ctx.createMediaStreamSource(stream);
    node.connect(this.dest);
    this.sources.set(track.id, { node, sink });
    track.addEventListener('ended', () => this.remove(track.id));
    this.onChange?.(this.track);
  }

  remove(id: string) {
    const s = this.sources.get(id);
    if (!s) return;
    s.node.disconnect();
    s.sink.srcObject = null;
    this.sources.delete(id);
  }

  get count() {
    return this.sources.size;
  }

  get track(): MediaStreamTrack {
    return this.dest.stream.getAudioTracks()[0];
  }
}
