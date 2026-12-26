/**
 * Realtime session config for Firsthand, built on the server when it mints a
 * Sign-Speak client secret. The browser can only choose from the safe options
 * below; everything else is fixed here.
 *
 * One session carries all three live modalities:
 *  - slr: the Deaf participant's signing -> English text (IRIS 5)
 *  - asr: the meeting's audio -> English text
 *  - slg: the avatar, which signs whatever we send with `slg.render`
 */

export const SLR_MODELS = ['iris.5.glance', 'iris.5.view', 'iris.5.gaze'] as const;
export type SlrModel = (typeof SLR_MODELS)[number];

/** v2 avatars support a solid backdrop, so the avatar blends into the panel. */
export const AVATARS = ['v2-subject-2', 'v2-subject-1', 'v2-subject-3', 'default-female', 'default-male'] as const;
export type AvatarId = (typeof AVATARS)[number];

export interface SessionOptions {
  /** Final recognition model. view is the default: as fast as glance after you stop, and more accurate. */
  model?: string;
  /**
   * Read the signing as it comes in instead of all at once when it stops, so the final text is
   * ready sooner. On by default: Sign-Speak measures it at 0.1% less accurate with view (4.1%
   * with glance). Whether locked words are also spoken early is the controller's choice.
   */
  continuous?: boolean;
  /** Start and stop recognition automatically when the user starts or stops signing. */
  handsFree?: boolean;
  avatar?: string;
  /** Solid avatar background colour, so it blends with the panel. */
  background?: string;
}

export interface RealtimeSessionConfig {
  modalities: Array<'slr' | 'asr' | 'slg'>;
  slr: {
    model: SlrModel;
    /** Preview: lock phrases while the user is still signing. */
    continuous: boolean;
    eagerness?: 'eager' | 'balanced' | 'patient';
    interim: { model: 'iris.5.glimpse'; rate_hz: number };
    sign_activity_detection?: { enabled: boolean; autotrigger: boolean };
  };
  asr: { model: 'asr.1'; hint?: string };
  slg: {
    model: 'slg.3.md';
    avatar: AvatarId;
    size: '480p';
    background: 'solid' | 'original';
    background_color?: string;
    discourse_management: boolean;
  };
}

const HEX = /^#[0-9a-fA-F]{6}$/;

export function buildSession(opts: SessionOptions = {}): {
  session: RealtimeSessionConfig;
  beta: string;
} {
  const model: SlrModel = (SLR_MODELS as readonly string[]).includes(opts.model ?? '')
    ? (opts.model as SlrModel)
    : 'iris.5.view';
  const continuous = opts.continuous !== false;
  const avatar: AvatarId = (AVATARS as readonly string[]).includes(opts.avatar ?? '')
    ? (opts.avatar as AvatarId)
    : 'v2-subject-2';
  // Hands-free by default: Sign Activity Detection starts and stops recognition by itself.
  const handsFree = opts.handsFree ?? true;
  const background = opts.background && HEX.test(opts.background) ? opts.background : '#F3F2F1';

  const session: RealtimeSessionConfig = {
    modalities: ['slr', 'asr', 'slg'],
    slr: {
      model,
      // Most of the sentence is already read when the signer stops, so the final text comes sooner.
      continuous,
      // When words do lock early, keep the model's own pace: 'eager' locks sooner but corrects less.
      ...(continuous ? { eagerness: 'balanced' as const } : {}),
      // The live preview of the words, from the light model, 4 times a second.
      interim: { model: 'iris.5.glimpse', rate_hz: 4 },
      ...(handsFree ? { sign_activity_detection: { enabled: true, autotrigger: true } } : {}),
    },
    asr: { model: 'asr.1' },
    slg: {
      model: 'slg.3.md',
      avatar,
      size: '480p',
      ...(avatar.startsWith('v2-')
        ? { background: 'solid' as const, background_color: background }
        : { background: 'original' as const }),
      discourse_management: true,
    },
  };
  const beta = [continuous && 'slr-continuous', handsFree && 'sign-activity-detection'].filter(Boolean).join(', ');
  return { session, beta };
}

/** What the person who signed is announced as, before their words are spoken. */
export function attentionLine(name: string): string {
  return `${cleanName(name)} is signing.`;
}

export function speakingLine(name: string, text: string): string {
  return `${cleanName(name)}, via ASL: ${text.trim()}`;
}

export function cleanName(name: string): string {
  const n = (name ?? '').replace(/[^\p{L}\p{N} .'-]/gu, '').trim().slice(0, 40);
  return n || 'A Deaf participant';
}

/** Posted once in the meeting's chat, so nobody's voice is processed without being told. */
export function noticeLine(name: string): string {
  return `${cleanName(name)} is using Firsthand to sign in this meeting. An AI turns their ASL into the voice you hear, and it can make mistakes. While it is on, this meeting's sound goes to Sign-Speak so it can be signed for them.`;
}
