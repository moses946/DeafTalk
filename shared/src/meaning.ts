/**
 * Catches readings whose meaning may have flipped. While someone signs, IRIS 5 sends a live
 * preview from a faster model; when they stop, the careful model sends the final text. If the two
 * disagree about a "not", a number or a day, the sentence waits for the signer, however confident
 * IRIS 5 is: confidence stayed high on sentences that were wrong.
 *
 * It can't catch a mistake both readings make. Only "check each sentence" does that.
 */
const NEGATION = /^(not|no|never|none|nobody|nothing|neither|nor|cannot|without)$|n't$/;
const DAYS = /^(monday|tuesday|wednesday|thursday|friday|saturday|sunday|today|tomorrow|tonight|yesterday)$/;
// "one" is left out: it is usually a pronoun ("the last one").
const NUMBERS = ['zero', '', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty'];
const LARGE: Record<string, string> = { thirty: '30', forty: '40', fifty: '50', sixty: '60', seventy: '70', eighty: '80', ninety: '90', hundred: '100', thousand: '1000', million: '1000000' };

const words = (s: string) => s.toLowerCase().replace(/[’‘]/g, "'").replace(/[^a-z0-9' ]/g, ' ').split(/\s+/).filter(Boolean);

/** The words that can turn a sentence around, in one spelling each: "can't" and "not" count the same. */
export function keyWords(text: string): string[] {
  const out: string[] = [];
  for (const w of words(text)) {
    if (NEGATION.test(w)) out.push('not');
    else if (DAYS.test(w) || /^\d+$/.test(w)) out.push(w);
    else if (LARGE[w]) out.push(LARGE[w]);
    else if (w && NUMBERS.indexOf(w) >= 0) out.push(String(NUMBERS.indexOf(w)));
  }
  return out.sort();
}

function extra(a: string[], b: string[]): string[] {
  const left = [...b];
  return a.filter((w) => {
    const i = left.indexOf(w);
    if (i < 0) return true;
    left.splice(i, 1);
    return false;
  });
}

/** Whether the live preview and the final text disagree about a "not", a number or a day. */
export function meaningDiffers(preview: string, final: string): boolean {
  if (!preview.trim() || !final.trim()) return false;
  const p = keyWords(preview);
  const f = keyWords(final);
  if (extra(p, f).length) return true;
  // The preview may simply have been cut short, so a word only the final has counts just when the
  // preview had got (nearly) to the end.
  return extra(f, p).length > 0 && reachedEnd(words(preview), words(final));
}

function reachedEnd(preview: string[], final: string[]): boolean {
  return preview.length >= final.length * 0.8 || final.slice(-2).includes(preview[preview.length - 1]);
}
