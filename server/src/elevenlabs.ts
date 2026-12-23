/**
 * ElevenLabs text-to-speech: natural voices with low latency (Flash model). Used for the
 * voice Firsthand speaks into the meeting when ELEVENLABS_API_KEY is set; Sign-Speak's tts.1
 * stays as the fallback.
 *
 * Voices: ELEVENLABS_VOICE_FEMALE / ELEVENLABS_VOICE_MALE pick exact voices. Without them,
 * the first female and male voice from the account's default voices is used, looked up once
 * through the API. Looking them up, not hardcoding ids, keeps working when ElevenLabs
 * replaces its default voices.
 */
export type Gender = 'female' | 'male';

export interface ElevenLabsOptions {
  apiKey: string;
  model?: string;
  voices?: Partial<Record<Gender, string>>;
  baseUrl?: string;
  fetch?: typeof fetch;
}

interface VoiceListing {
  voices?: Array<{ voice_id: string; name?: string; labels?: Record<string, string> }>;
}

/** After this, /api/speak falls back to Sign-Speak tts.1. */
const TIMEOUT_MS = 6000;

export class ElevenLabsError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export function createElevenLabs(o: ElevenLabsOptions) {
  const base = (o.baseUrl ?? 'https://api.elevenlabs.io').replace(/\/$/, '');
  const f = o.fetch ?? fetch;
  const model = o.model ?? 'eleven_flash_v2_5';
  let voices: Promise<Record<Gender, string>> | null = null;

  async function lookUpVoices(): Promise<Record<Gender, string>> {
    if (o.voices?.female && o.voices?.male) return o.voices as Record<Gender, string>;
    const res = await f(`${base}/v2/voices?voice_type=default&page_size=100`, { headers: { 'xi-api-key': o.apiKey }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) throw new ElevenLabsError(res.status, `ElevenLabs voice list failed (${res.status})`);
    const list = ((await res.json()) as VoiceListing).voices ?? [];
    const pick = (g: Gender) => {
      const of = list.filter((v) => v.labels?.gender?.toLowerCase() === g);
      // Conversational voices suit a meeting best.
      return (of.find((v) => /conversation/i.test(v.labels?.use_case ?? v.labels?.['use case'] ?? '')) ?? of[0] ?? list[0])?.voice_id;
    };
    const female = o.voices?.female ?? pick('female');
    const male = o.voices?.male ?? pick('male');
    if (!female || !male) throw new ElevenLabsError(502, 'No ElevenLabs voices found for this account');
    return { female, male };
  }

  return {
    model,
    /** The voice ids in use (looked up on first use). */
    voices(): Promise<Record<Gender, string>> {
      voices ??= lookUpVoices().catch((e) => {
        voices = null; // try again next time
        throw e;
      });
      return voices;
    },

    /** MP3 for `text`, in the female or male voice. */
    async speech(text: string, gender: Gender): Promise<ArrayBuffer> {
      const id = (await this.voices())[gender];
      const res = await f(`${base}/v1/text-to-speech/${encodeURIComponent(id)}?output_format=mp3_44100_64`, {
        method: 'POST',
        headers: { 'xi-api-key': o.apiKey, 'Content-Type': 'application/json', Accept: 'audio/mpeg' },
        body: JSON.stringify({ text, model_id: model }),
        // A hung request must not stall the signer's voice: Sign-Speak tts.1 takes over.
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!res.ok) {
        const detail = await res.text().catch(() => '');
        throw new ElevenLabsError(res.status, `ElevenLabs speech failed (${res.status}) ${detail.slice(0, 200)}`);
      }
      return res.arrayBuffer();
    },
  };
}

export type ElevenLabs = ReturnType<typeof createElevenLabs>;
