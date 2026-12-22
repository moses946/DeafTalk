// Scoring for the human accuracy test. Pure functions, unit-tested.

export const words = (s) => String(s).toLowerCase().replace(/[’]/g, "'").replace(/[^a-z0-9' ]/g, ' ').split(/\s+/).filter(Boolean);

/** Word error rate: edits needed to turn the reading into what was signed, per signed word. */
export function wer(expected, got) {
  const a = words(expected);
  const b = words(got);
  if (!a.length) return b.length ? 1 : 0;
  let prev = b.map((_, i) => i + 1);
  prev.unshift(0);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = row;
  }
  return prev[b.length] / a.length;
}

const NEG = /\b(not|no|never|none|nobody|nothing|cannot|\w+n't)\b/g;
const NUM = /\b(\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|million)\b/g;
const all = (s, re) => (String(s).toLowerCase().replace(/’/g, "'").match(re) ?? []).sort().join(' ');
const sentences = (s) => String(s).split(/[.!?]+/).filter((x) => x.trim()).length;

/** Reasons a reading may say something different from what was signed. A person still decides. */
export function flags(expected, got) {
  const f = [];
  if (!String(got).trim()) return ['nothing recognised'];
  if (all(expected, NEG) !== all(got, NEG)) f.push('negation differs');
  if (all(expected, NUM) !== all(got, NUM)) f.push('number differs');
  if ((String(expected).match(/\?/g) ?? []).length !== (String(got).match(/\?/g) ?? []).length) f.push('question changed');
  if (sentences(got) < sentences(expected)) f.push('sentence missing');
  if (wer(expected, got) > 0.4) f.push('many words differ');
  return f;
}

/**
 * What a confidence threshold would do. `rows` have confidence and wrong (true when the meaning
 * changed). spokenWrong: wrong sentences said without review; heldRight: good ones held back.
 */
export function atThreshold(rows, t) {
  const spoken = rows.filter((r) => r.confidence == null || r.confidence >= t);
  const held = rows.filter((r) => !spoken.includes(r));
  return { threshold: t, spoken: spoken.length, spokenWrong: spoken.filter((r) => r.wrong).length, held: held.length, heldRight: held.filter((r) => !r.wrong).length };
}

export const csvCell = (v) => (/[",\n]/.test(String(v ?? '')) ? `"${String(v).replace(/"/g, '""')}"` : String(v ?? ''));

export function parseCsv(text) {
  const rows = [[]];
  let cell = '';
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') (cell += '"'), i++;
      else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ',') rows.at(-1).push(cell), (cell = '');
    else if (c === '\n') rows.at(-1).push(cell), (cell = ''), rows.push([]);
    else if (c !== '\r') cell += c;
  }
  if (cell || rows.at(-1).length) rows.at(-1).push(cell);
  const [head, ...body] = rows.filter((r) => r.length > 1);
  return body.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ''])));
}
