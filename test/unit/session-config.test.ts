import { describe, expect, it } from 'vitest';
import { attentionLine, buildSession, cleanName, speakingLine } from '../../shared/src/session-config.ts';

describe('buildSession', () => {
  it('defaults to hands-free whole sentences: view, glimpse preview, all three modalities, sign activity detection', () => {
    const { session, beta } = buildSession();
    expect(session.modalities).toEqual(['slr', 'asr', 'slg']);
    expect(session.slr.model).toBe('iris.5.view');
    expect(session.slr.interim).toEqual({ model: 'iris.5.glimpse', rate_hz: 4 });
    expect(session.slr.continuous).toBe(true);
    expect(session.slr.eagerness).toBe('balanced');
    expect(session.slr.sign_activity_detection).toEqual({ enabled: true, autotrigger: true });
    expect(beta).toBe('slr-continuous, sign-activity-detection');
    expect(session.slg).toMatchObject({ model: 'slg.3.md', background: 'solid', discourse_management: true });
  });

  it('push-to-sign when hands-free is turned off', () => {
    const { session, beta } = buildSession({ handsFree: false });
    expect(session.slr.sign_activity_detection).toBeUndefined();
    expect(beta).toBe('slr-continuous');
  });

  it('reads as the signing comes in, at the model\'s own pace', () => {
    const { session, beta } = buildSession({ continuous: true });
    expect(session.slr.continuous).toBe(true);
    expect(session.slr.eagerness).toBe('balanced');
    expect(beta).toBe('slr-continuous, sign-activity-detection');
  });

  it('uses the original backdrop for avatars that cannot take a solid one', () => {
    const { session } = buildSession({ avatar: 'default-male' });
    expect(session.slg.background).toBe('original');
    expect(session.slg.background_color).toBeUndefined();
  });
});

describe('announcement lines', () => {
  it('announces the signer by name, and falls back when there is none', () => {
    expect(attentionLine('James')).toBe('James is signing.');
    expect(attentionLine('')).toBe('A Deaf participant is signing.');
    expect(speakingLine('James', ' Can we go back to slide 3? ')).toBe('James, via ASL: Can we go back to slide 3?');
  });

  it('strips markup from names', () => {
    expect(cleanName('<b>Ann</b>')).toBe('bAnnb');
    expect(cleanName('José O\'Neil-Smith')).toBe("José O'Neil-Smith");
  });
});

it('continuous reading can still be turned off', () => {
  const { session, beta } = buildSession({ continuous: false });
  expect(session.slr.continuous).toBe(false);
  expect(beta).toBe('sign-activity-detection');
});
