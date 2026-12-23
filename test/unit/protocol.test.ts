import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, withDefaults } from '../../extension/src/protocol.ts';

describe('withDefaults', () => {
  it('moves settings saved with the old hosted server to the new one', () => {
    for (const serverUrl of ['https://deaftalk-hbc0.onrender.com', 'https://deaftalk-hbc0.onrender.com/']) {
      expect(withDefaults({ serverUrl, name: 'James' })).toMatchObject({ serverUrl: DEFAULT_SETTINGS.serverUrl, name: 'James' });
    }
  });

  it('keeps a self-hosted server', () => {
    expect(withDefaults({ serverUrl: 'http://localhost:8787' }).serverUrl).toBe('http://localhost:8787');
  });
});
