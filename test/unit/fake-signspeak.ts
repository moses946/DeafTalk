/** A fake of the parts of the Sign-Speak v1 API that DeafTalk calls, as a fetch function. */
export interface FakeCall {
  method: string;
  path: string;
  headers: Record<string, string>;
  body: any;
}

export function fakeSignSpeak(behaviour: { fail?: { status: number; code: string } } = {}) {
  const calls: FakeCall[] = [];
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
    if (path === '/audio/speech') {
      return new Response(new Uint8Array([0x49, 0x44, 0x33, 1, 2, 3]), { headers: { 'Content-Type': 'audio/mpeg' } });
    }
    return Response.json({ error: { code: 'not_found', message: path } }, { status: 404 });
  };
  return { fetch: fetchFn, calls };
}
