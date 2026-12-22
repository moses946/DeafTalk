// Human accuracy test: how often does IRIS 5 change what a real signer said, and does its
// confidence warn us?
//
// 1. Put one clip per sentence in a folder, each with a text file of what was signed:
//      eval/anna-01.mp4   eval/anna-01.txt      ("eval/" is ignored by git: never commit people)
// 2. SIGN_SPEAK_API_KEY=... node scripts/iris-eval.mjs eval
//    Every clip is read by IRIS 5 View and Gaze. Writes eval/results.csv.
// 3. Open results.csv. In the "wrong" column put y when the meaning changed, n when it did not
//    (the "check" column lists likely reasons). Ideally the signer does this.
// 4. node scripts/iris-eval.mjs --score eval/results.csv
//    Shows, per model, what each confidence threshold would have let through.
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { basename, extname, join } from 'node:path';
import { atThreshold, csvCell, flags, parseCsv, wer } from './lib/score.mjs';

const args = process.argv.slice(2);
const MODELS = ['iris.5.view', 'iris.5.gaze'];
const COLS = ['clip', 'model', 'signed', 'read', 'confidence', 'wer', 'check', 'wrong'];

if (args[0] === '--score') {
  const rows = parseCsv(readFileSync(args[1], 'utf8'));
  const judged = rows.filter((r) => /^[yn]/i.test(r.wrong));
  if (judged.length < rows.length) console.log(`${rows.length - judged.length} of ${rows.length} rows have no y/n in "wrong" and are left out.`);
  for (const model of [...new Set(judged.map((r) => r.model))]) {
    const m = judged.filter((r) => r.model === model).map((r) => ({ confidence: r.confidence === '' ? null : Number(r.confidence), wrong: /^y/i.test(r.wrong) }));
    console.log(`\n${model}: ${m.filter((r) => !r.wrong).length} of ${m.length} sentences kept their meaning`);
    console.table([0, 0.6, 0.7, 0.8, 0.85, 0.9, 0.95].map((t) => atThreshold(m, t)));
  }
  process.exit(0);
}

const dir = args[0];
const key = process.env.SIGN_SPEAK_API_KEY;
if (!dir || !key) {
  console.error('usage: SIGN_SPEAK_API_KEY=... node scripts/iris-eval.mjs <folder>   |   node scripts/iris-eval.mjs --score <results.csv>');
  process.exit(2);
}
const base = process.env.SIGN_SPEAK_BASE_URL ?? 'https://api.sign-speak.com/v1';
const auth = { Authorization: `Bearer ${key}` };
const MIME = { '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm' };

async function read(file, model) {
  const res = await fetch(`${base}/sign/translations`, {
    method: 'POST',
    headers: { ...auth, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, input: { data: readFileSync(file).toString('base64'), mime_type: MIME[extname(file).toLowerCase()] } }),
  });
  let job = await res.json();
  if (!res.ok) throw new Error(job.error?.message ?? `HTTP ${res.status}`);
  const end = Date.now() + 180_000;
  while (['queued', 'in_progress'].includes(job.status)) {
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 1500));
    job = await (await fetch(`${base}/sign/translations/${job.id}`, { headers: auth })).json();
  }
  if (job.status !== 'completed') throw new Error(job.error?.message ?? job.status);
  return job;
}

const clips = readdirSync(dir).filter((f) => MIME[extname(f).toLowerCase()]).sort();
const jobs = [];
for (const f of clips) {
  const txt = join(dir, `${basename(f, extname(f))}.txt`);
  if (!existsSync(txt)) {
    console.error(`skipped ${f}: no ${basename(txt)} saying what was signed`);
    continue;
  }
  for (const model of MODELS) jobs.push({ clip: f, model, signed: readFileSync(txt, 'utf8').trim() });
}

let next = 0;
let failed = 0;
await Promise.all(
  Array.from({ length: 4 }, async () => {
    while (next < jobs.length) {
      const j = jobs[next++];
      try {
        const r = await read(join(dir, j.clip), j.model);
        j.read = r.text ?? '';
        j.confidence = r.confidence == null ? '' : r.confidence.toFixed(3);
        j.wer = wer(j.signed, j.read).toFixed(2);
        j.check = flags(j.signed, j.read).join('; ');
        j.wrong = '';
        console.log(`${j.clip} ${j.model} conf ${j.confidence} wer ${j.wer}${j.check ? ` [${j.check}]` : ''}\n  signed: ${j.signed}\n  read:   ${j.read}`);
      } catch (e) {
        failed++;
        j.failed = true;
        console.error(`${j.clip} ${j.model} FAILED: ${e.message}`);
      }
    }
  }),
);
const done = jobs.filter((j) => !j.failed);
const out = join(dir, 'results.csv');
writeFileSync(out, [COLS, ...done.map((j) => COLS.map((c) => j[c]))].map((r) => r.map(csvCell).join(',')).join('\n') + '\n');
console.log(`\n${done.length} readings (${failed} failed) written to ${out}. Fill in "wrong" (y/n), then run --score.`);
process.exit(failed ? 1 : 0);
