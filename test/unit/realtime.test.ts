import { afterEach, describe, expect, it, vi } from 'vitest';
import { RealtimeSession } from '../../shared/src/realtime.ts';

/** A peer connection on a network that lets HTTPS through but no media: nothing ever connects. */
function deadPeer() {
  const dc: any = { readyState: 'connecting', send: () => {} };
  const pc: any = {
    dc,
    iceGatheringState: 'complete',
    connectionState: 'new',
    localDescription: { sdp: 'v=0' },
    createDataChannel: () => dc,
    addTransceiver: () => ({ sender: { replaceTrack: async () => {} } }),
    createOffer: async () => ({}),
    setLocalDescription: async () => {},
    setRemoteDescription: async () => {},
    getTransceivers: () => [],
    addEventListener: () => {},
    close: () => {},
  };
  return pc;
}

async function start() {
  const pc = deadPeer();
  const states: string[] = [];
  const rt = new RealtimeSession({ onState: (s) => states.push(s) });
  await rt.start({
    mint: async () => ({ client_secret: 's8k_cs_x', expires_at: 0, ice_servers: [] }),
    createPeerConnection: () => pc,
    fetch: (async () => new Response('v=0', { status: 201, headers: { Location: '/v1/realtime/calls/1' } })) as typeof fetch,
  });
  return { pc, rt, states };
}

describe('RealtimeSession', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('is not "waiting" just because the HTTP call was accepted', async () => {
    const { rt, states } = await start();
    expect(rt.state).toBe('connecting');
    expect(states).toEqual(['connecting']);
  });

  it('counts session.created as a working connection, so slow admission does not fall back', async () => {
    const { rt, pc } = await start();
    pc.dc.onmessage({ data: JSON.stringify({ type: 'session.created' }) });
    expect(rt.state).toBe('waiting');
  });

  it('waits and goes live only when Sign-Speak says so', async () => {
    const { rt, pc } = await start();
    pc.dc.readyState = 'open';
    pc.dc.onmessage({ data: JSON.stringify({ type: 'session.waiting', queue_position: 2 }) });
    expect(rt.state).toBe('waiting');
    pc.dc.onmessage({ data: JSON.stringify({ type: 'session.admitted' }) });
    expect(rt.state).toBe('live');
  });
});
