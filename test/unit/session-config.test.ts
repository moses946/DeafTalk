import { describe, expect, it } from 'vitest';
import { attentionLine, buildSession, cleanName, speakingLine } from '../../shared/src/session-config.ts';

describe('buildSession', () => {
  it('defaults to glance with glimpse interim, all three modalities, push-to-sign', () => {
    const { session, beta } = buildSession();
    expect(session.modalities).toEqual(['slr', 'asr', 'slg']);
    expect(session.slr.model).toBe('iris.5.glance');
    expect(session.slr.interim.model).toBe('iris.5.glimpse');
    expect(session.slr.sign_activity_detection).toBeUndefined();
    expect(beta).toBe('slr-continuous');
    expect(session.slg).toMatchObject({ model: 'slg.3.md', background: 'solid', discourse_management: true });
  });

  it('uses the original backdrop for avatars that cannot take a solid one', () => {
    const { session } = buildSession({ avatar: 'default-male' });
    expect(session.slg.background).toBe('original');
    expect(session.slg.background_color).toBeUndefined();
  });
});

describe('announcement lines', () => {
  it('announces the signer by name, and falls back when there is none', () => {
    expect(attentionLine('James')).toBe('James has something to say.');
    expect(attentionLine('')).toBe('A Deaf participant has something to say.');
    expect(speakingLine('James', ' Can we go back to slide 3? ')).toBe('James, via ASL: Can we go back to slide 3?');
  });

  it('strips markup from names', () => {
    expect(cleanName('<b>Ann</b>')).toBe('bAnnb');
    expect(cleanName('José O\'Neil-Smith')).toBe("José O'Neil-Smith");
  });
});
