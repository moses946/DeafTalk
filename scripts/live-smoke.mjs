// Live smoke test: every end-to-end test, including real IRIS 5 recognition, with no human.
//
// A fake camera loops the sample signer clip (web-demo/static/media/signer-sample.mp4, a Sign-Speak
// avatar render). The clip starts and ends mid-sign, so it is framed by rest pauses: 3 s before and
// 10 s after of the signer's head and shoulders, hands out of frame, still facing the camera. That is
// what lets Sign Activity Detection see the signing stop (a frozen raised hand reads as signing).
// Runs against the hosted server unless FIRSTHAND_SERVER is set. Uses a little Sign-Speak credit.
//
//   npm run smoke                       # hosted server
//   ONLY='measured delay' npm run smoke   # one test, by name
//   FIRSTHAND_SERVER=http://localhost:8787 npm run smoke
//
// Needs ffmpeg, and Playwright's Chromium (`npx playwright install chromium`).
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const server = process.env.FIRSTHAND_SERVER ?? 'https://firsthand-74uy.onrender.com';
const cam = join(mkdtempSync(join(tmpdir(), 'firsthand-cam-')), 'signer.y4m');

const head = 'crop=220:130:(iw-220)/2:0,scale=-2:300,pad=640:480:(ow-iw)/2:40:color=0xB9BABA';
execFileSync('ffmpeg', [
  '-v', 'error', '-y', '-i', 'web-demo/static/media/signer-sample.mp4',
  '-filter_complex',
  '[0:v]split=3[a][b][c];' +
    `[a]trim=start_frame=0:end_frame=1,${head},fps=15,tpad=stop_mode=clone:stop_duration=3,format=yuv420p,setsar=1[pre];` +
    '[b]scale=640:480:force_original_aspect_ratio=decrease,pad=640:480:(ow-iw)/2:(oh-ih)/2:color=0xB9BABA,fps=15,format=yuv420p,setsar=1[mid];' +
    `[c]reverse,trim=start_frame=0:end_frame=1,${head},fps=15,tpad=stop_mode=clone:stop_duration=10,format=yuv420p,setsar=1[post];` +
    '[pre][mid][post]concat=n=3:v=1[v]',
  '-map', '[v]', cam,
]);
if (!existsSync(cam)) throw new Error('ffmpeg did not write the camera clip');

execFileSync('npm', ['run', 'build'], { stdio: 'inherit' });

// Wake the server first (a free Render instance can take a minute after sleeping).
for (let i = 0; i < 12; i++) {
  const ok = await fetch(`${server}/api/health`).then((r) => r.ok, () => false);
  if (ok) break;
  await new Promise((r) => setTimeout(r, 5000));
}

const files = readdirSync('test/e2e').filter((f) => f.endsWith('.e2e.mjs')).map((f) => join('test/e2e', f));
const run = spawnSync(process.execPath, ['--test', '--test-reporter=spec', '--test-concurrency=1', ...(process.env.ONLY ? [`--test-name-pattern=${process.env.ONLY}`] : []), ...files], {
  stdio: 'inherit',
  env: { ...process.env, FIRSTHAND_SERVER: server, IRIS_CAM: cam },
});
process.exit(run.status ?? 1);
