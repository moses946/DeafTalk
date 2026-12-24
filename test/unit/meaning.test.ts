import { describe, expect, it } from 'vitest';
import { keyWords, meaningDiffers } from '../../shared/src/meaning.ts';

describe('meaningDiffers', () => {
  it('catches a lost or added "not", in any spelling', () => {
    expect(meaningDiffers("We don't need to change the date", 'We need to change the date.')).toBe(true);
    expect(meaningDiffers('I agree with the plan', 'I do not agree with the plan.')).toBe(true);
    expect(meaningDiffers('I can not come', "I can't come.")).toBe(false);
    expect(meaningDiffers('I don’t know', "I don't know.")).toBe(false);
  });

  it('catches changed numbers and days, written either way', () => {
    expect(meaningDiffers('The meeting is at three', 'The meeting is at two.')).toBe(true);
    expect(meaningDiffers('The meeting is at 3', 'The meeting is at three.')).toBe(false);
    expect(meaningDiffers('See you Monday', 'See you Tuesday.')).toBe(true);
  });

  it('does not stop a sentence for harmless differences or a preview that was cut short', () => {
    expect(meaningDiffers('Can we go back last slide', 'Can we go back to the last slide?')).toBe(false);
    expect(meaningDiffers('Can we go', "Can we go back to the last slide? I didn't see it.")).toBe(false);
    expect(meaningDiffers('That is the last one', 'That is the last slide.')).toBe(false);
    expect(meaningDiffers('', "I don't know.")).toBe(false);
  });

  it('spells key words one way', () => {
    expect(keyWords("I can't pay twelve on Friday")).toEqual(['12', 'friday', 'not']);
  });
});
