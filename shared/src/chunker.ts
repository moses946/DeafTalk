/**
 * "Speak while I sign": turns IRIS 5's locked words into spoken chunks during a turn.
 *
 * In continuous mode Sign-Speak streams `slr.transcript.delta` with segments; a segment whose
 * status is `final` is locked and is not expected to change. Rather than wait for the whole
 * sentence (`slr.transcript.done`), we speak locked words in chunks of a few words, so the
 * meeting hears the start of a long sentence while the signer is still signing.
 *
 * If locked words ever do change (the new locked text no longer starts with what we spoke),
 * chunking stops for the turn and the rest is spoken from the final text.
 */

/** Fewer locked words than this wait for more, unless they end a clause. Keeps speech natural. */
export const CHUNK_MIN_WORDS = 4;

export interface LockSegment {
  text: string;
  status?: string;
  confidence?: number;
}

const words = (s: string) => s.trim().split(/\s+/).filter(Boolean);
const norm = (w: string) => w.toLowerCase().replace(/[^\p{L}\p{N}']/gu, '');

/** The locked text of a delta: its leading run of `final` segments, if none is unsure. */
export function lockedText(segments: LockSegment[], minConfidence = 0): string | null {
  const out: string[] = [];
  for (const s of segments) {
    if (s.status !== 'final') break;
    if (typeof s.confidence === 'number' && s.confidence < minConfidence) return null;
    out.push(s.text);
  }
  return out.join(' ').trim();
}

export class Chunker {
  private spoken: string[] = [];
  private broken = false;

  constructor(private minWords = CHUNK_MIN_WORDS) {}

  reset() {
    this.spoken = [];
    this.broken = false;
  }

  /** How many words of this turn have gone out as chunks. */
  get spokenWords() {
    return this.spoken.length;
  }

  /** Stop chunking for the rest of the turn (e.g. IRIS 5 is unsure). */
  stop() {
    this.broken = true;
  }

  /** The locked text so far: returns the next chunk to speak, or null to keep waiting. */
  onLocked(locked: string | null): string | null {
    if (this.broken || locked === null) {
      if (locked === null) this.broken = true;
      return null;
    }
    const w = words(locked);
    for (let i = 0; i < this.spoken.length; i++) {
      if (norm(w[i] ?? '') !== norm(this.spoken[i])) {
        this.broken = true;
        return null;
      }
    }
    const fresh = w.slice(this.spoken.length);
    if (!fresh.length) return null;
    const endsClause = /[.!?,;:]$/.test(fresh[fresh.length - 1]);
    if (fresh.length < this.minWords && !endsClause) return null;
    this.spoken.push(...fresh);
    return fresh.join(' ');
  }

  /** The final sentence: what is left to speak after the chunks ('' when all of it was said). */
  remainder(final: string): string {
    const w = words(final);
    let i = 0;
    while (i < this.spoken.length && i < w.length && norm(w[i]) === norm(this.spoken[i])) i++;
    return w.slice(i).join(' ');
  }
}
