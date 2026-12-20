import { describe, expect, it } from 'vitest';
import { Chunker, lockedText } from '../../shared/src/chunker.ts';

describe('lockedText', () => {
  it('joins the leading run of final segments', () => {
    expect(lockedText([{ text: 'I think', status: 'final' }, { text: 'we should', status: 'final' }, { text: 'move', status: 'tentative' }])).toBe('I think we should');
  });
  it('is empty when nothing is locked, and null when a locked segment is unsure', () => {
    expect(lockedText([{ text: 'I', status: 'tentative' }])).toBe('');
    expect(lockedText([{ text: 'I think', status: 'final', confidence: 0.3 }], 0.6)).toBeNull();
  });
});

describe('Chunker', () => {
  it('waits for enough words, then speaks only the new ones', () => {
    const c = new Chunker(4);
    expect(c.onLocked('I think')).toBeNull();
    expect(c.onLocked('I think we should')).toBe('I think we should');
    expect(c.onLocked('I think we should move')).toBeNull();
    expect(c.onLocked('I think we should move the launch to')).toBe('move the launch to');
    expect(c.remainder('I think we should move the launch to Friday.')).toBe('Friday.');
  });
  it('lets a short clause through when it ends in punctuation', () => {
    const c = new Chunker(4);
    expect(c.onLocked('Yes,')).toBe('Yes,');
  });
  it('stops chunking if locked words change, and speaks the rest from the final text', () => {
    const c = new Chunker(2);
    expect(c.onLocked('Can we go')).toBe('Can we go');
    expect(c.onLocked('Could we go back')).toBeNull();
    expect(c.onLocked('Can we go back to the slide')).toBeNull(); // stays stopped this turn
    expect(c.remainder('Can we go back to the slide?')).toBe('back to the slide?');
  });
  it('ignores case and punctuation when matching the final text', () => {
    const c = new Chunker(2);
    c.onLocked('hello everyone');
    expect(c.remainder('Hello, everyone. Good morning.')).toBe('Good morning.');
  });
});
