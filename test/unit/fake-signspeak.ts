/** A fake of the parts of the Sign-Speak v1 API that Firsthand calls, as a fetch function. */
export interface FakeCall {
  method: string;
  path: string;
  headers: Record<string, string>;
  body: any;
}

export function fakeSignSpeak(behaviour: { fail?: { status: number; code: string } } = {}) {
  const calls: FakeCall[] = [];
  let polls = 0;
  const fetchFn: typeof fetch = async (input, init) => {
    const url = new URL(typeof input === 'string' ? input : (input as Request).url);
    const headers = Object.fromEntries(new Headers(init?.headers).entries());
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    const path = url.pathname.replace(/^\/v1/, '');
    calls.push({ method: init?.method ?? 'GET', path, headers, body });

    if (behaviour.fail) {
      return Response.json({ error: { code: behaviour.fail.code, message: 'fake failure' } }, { status: behaviour.fail.status });
    }
    if (headers.authorization !== 'Bearer s8k_sk_test') {
      return Response.json({ error: { code: 'invalid_api_key', message: 'bad key' } }, { status: 401 });
    }
    if (path === '/realtime/client_secrets') {
      return Response.json({
        id: 'cs_1',
        object: 'realtime.client_secret',
        client_secret: { value: 's8k_cs_fake', expires_at: 1_900_000_000 },
        session: body.session,
        ice_servers: [{ urls: 'stun:stun.example:3478' }],
      });
    }
    if (path === '/sign/translations' && (init?.method ?? 'GET') === 'POST') {
      return Response.json({ id: 'slrtx_1', status: 'queued' }, { status: 202 });
    }
    if (path === '/sign/translations/slrtx_1') {
      polls++;
      return Response.json(
        polls < 2
          ? { id: 'slrtx_1', status: 'in_progress' }
          : { id: 'slrtx_1', status: 'completed', text: 'Can we go back to the last slide?', confidence: 0.98, segments: [{ start: 0.3, end: 2.7, text: 'Can we go back to the last slide?' }] },
      );
    }
    if (path === '/sign/generations' && (init?.method ?? 'GET') === 'POST') {
      return Response.json({ id: 'slggen_1', status: 'queued' }, { status: 202 });
    }
    if (path === '/sign/generations/slggen_1') {
      return Response.json({ id: 'slggen_1', status: 'completed', output: { url: 'https://cdn.example/a.mp4', duration_sec: 3 } });
    }
    if (path === '/audio/speech') {
      return new Response(new Uint8Array([0x49, 0x44, 0x33, 1, 2, 3]), { headers: { 'Content-Type': 'audio/mpeg' } });
    }
    return Response.json({ error: { code: 'not_found', message: path } }, { status: 404 });
  };
  return { fetch: fetchFn, calls };
}
