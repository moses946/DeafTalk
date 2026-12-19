/**
 * Realtime spike: one Sign-Speak session with slr + asr + slg, driven from a page.
 * Logs every event with a timestamp in window.__log so the runner can measure latency.
 */
import { RealtimeSession } from '../../shared/src/realtime.ts';

const t0 = performance.now();
const log: Array<{ t: number; kind: string; data: unknown }> = [];
(window as any).__log = log;
const push = (kind: string, data: unknown) => {
  log.push({ t: Math.round(performance.now() - t0), kind, data });
  const pre = document.getElementById('log');
  if (pre) pre.textContent += `${kind} ${JSON.stringify(data).slice(0, 200)}\n`;
};

async function run(params: URLSearchParams) {
  const media = await navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 480 }, audio: true });
  push('media', media.getTracks().map((t) => t.kind));
  const rt = new RealtimeSession({
    onEvent: (e) => push('event', e),
    onState: (s, d) => push('state', { s, d }),
    onAvatar: (stream) => {
      push('avatar-track', true);
      const v = document.getElementById('avatar') as HTMLVideoElement;
      v.srcObject = stream;
      v.play().catch(() => {});
      let frames = 0;
      const tick = () => {
        frames++;
        (window as any).__avatarFrames = frames;
        (v as any).requestVideoFrameCallback?.(tick);
      };
      (v as any).requestVideoFrameCallback?.(tick);
    },
  });
  (window as any).__rt = rt;
  await rt.start({
    mint: async () => {
      const r = await fetch('/api/session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ handsFree: params.get('handsFree') === '1' }),
      });
      if (!r.ok) throw new Error(await r.text());
      return r.json();
    },
    videoTrack: media.getVideoTracks()[0],
    audioTrack: media.getAudioTracks()[0],
  });
  push('started', true);
}

run(new URLSearchParams(location.search)).catch((e) => push('fatal', String(e?.message ?? e)));
