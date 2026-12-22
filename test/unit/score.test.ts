import { describe, expect, it } from 'vitest';
// @ts-expect-error plain JS module
import { atThreshold, csvCell, flags, parseCsv, wer } from '../../scripts/lib/score.mjs';

describe('accuracy scoring', () => {
  it('word error rate counts missing, extra and changed words', () => {
    expect(wer('Can we go back?', 'can we go back')).toBe(0);
    expect(wer('one two three four', 'one two four')).toBe(0.25);
    expect(wer('hello', '')).toBe(1);
  });

  it('flags what can flip a meaning', () => {
    expect(flags("I don't agree.", 'I agree.')).toContain('negation differs');
    expect(flags('Take fifteen.', 'Take fifty.')).toContain('number differs');
    expect(flags('Same words.', 'Same words.')).toEqual([]);
    expect(flags('Hi.', '')).toEqual(['nothing recognised']);
  });

  it('catches the reading that scored 0.89 while dropping a sentence and a question', () => {
    const f = flags(
      "Hello, how are you feeling today? How's your day been so far? Can you tell me more about your plans for the weekend?",
      'Hello, how are you feeling today? Tell me more about your plans for the weekend.',
    );
    expect(f).toEqual(expect.arrayContaining(['question changed', 'sentence missing']));
  });

  it('shows what a threshold lets through and holds back', () => {
    const rows = [
      { confidence: 0.95, wrong: false },
      { confidence: 0.89, wrong: true },
      { confidence: 0.7, wrong: false },
    ];
    expect(atThreshold(rows, 0.6)).toMatchObject({ spoken: 3, spokenWrong: 1, held: 0 });
    expect(atThreshold(rows, 0.9)).toMatchObject({ spoken: 1, spokenWrong: 0, held: 2, heldRight: 1 });
  });

  it('CSV survives commas, quotes and new lines', () => {
    const cells = ['a,b', 'say "hi"', 'two\nlines'];
    const text = `x,y,z\n${cells.map(csvCell).join(',')}\n`;
    expect(parseCsv(text)).toEqual([{ x: cells[0], y: cells[1], z: cells[2] }]);
  });
});
