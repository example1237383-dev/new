// Signaling + pairing smoke test for the PHONE CONNECT server.
// Starts the real server on an ephemeral port and drives two WebSocket peers.
import assert from 'node:assert/strict';
import { WebSocket } from 'ws';
import { createAppServer } from '../server/index.js';

const { server, rooms, close } = createAppServer();

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const { port } = server.address();
const httpBase = `http://127.0.0.1:${port}`;
const wsBase = `ws://127.0.0.1:${port}/ws`;

function client() {
  const socket = new WebSocket(wsBase);
  const queue = [];
  const waiters = [];
  socket.on('message', (raw) => {
    const message = JSON.parse(raw.toString('utf8'));
    const waiter = waiters.shift();
    if (waiter) waiter(message);
    else queue.push(message);
  });
  return {
    socket,
    open: () =>
      new Promise((resolve, reject) => {
        socket.once('open', resolve);
        socket.once('error', reject);
      }),
    next: (timeoutMs = 3000) =>
      new Promise((resolve, reject) => {
        if (queue.length) return resolve(queue.shift());
        const timer = setTimeout(() => reject(new Error('timed out waiting for message')), timeoutMs);
        waiters.push((message) => {
          clearTimeout(timer);
          resolve(message);
        });
      }),
    send: (message) => socket.send(JSON.stringify(message)),
    close: () => socket.close(),
  };
}

const results = [];
function pass(name) {
  results.push(name);
  console.log(`ok - ${name}`);
}

try {
  // Health endpoint
  const health = await fetch(`${httpBase}/api/health`).then((r) => r.json());
  assert.equal(health.ok, true);
  assert.equal(health.service, 'phone-connect');
  pass('health endpoint responds');

  // ICE endpoint advertises STUN servers
  const ice = await fetch(`${httpBase}/api/ice`).then((r) => r.json());
  assert.ok(Array.isArray(ice.iceServers) && ice.iceServers.length > 0);
  assert.ok(JSON.stringify(ice.iceServers).includes('stun:'));
  pass('ice endpoint advertises STUN servers');

  // Unknown route falls back to the SPA shell (or 503 before a build exists)
  const spa = await fetch(`${httpBase}/join?token=abcdefghijklmnop`, {
    headers: { accept: 'text/html' },
  });
  assert.ok([200, 503].includes(spa.status), `unexpected SPA status ${spa.status}`);
  pass('SPA fallback serves client routes');

  // Host creates a room
  const host = client();
  await host.open();
  host.send({ t: 'create' });
  const room = await host.next();
  assert.equal(room.t, 'room');
  assert.match(room.token, /^[A-Za-z0-9_-]{32}$/);
  assert.ok(room.expiresAt > Date.now());
  pass('host receives a pairing token');

  // Guest joins with the token
  const guest = client();
  await guest.open();
  guest.send({ t: 'join', token: room.token });
  const joined = await guest.next();
  assert.equal(joined.t, 'joined');
  assert.equal(joined.role, 'guest');
  const peerJoined = await host.next();
  assert.equal(peerJoined.t, 'peer-joined');
  assert.equal(rooms.get(room.token).guest !== null, true);
  pass('guest joins and host is notified');

  // Offer / answer / ICE relay in both directions
  host.send({ t: 'signal', data: { kind: 'offer', sdp: { type: 'offer', sdp: 'v=0 host' } } });
  const offer = await guest.next();
  assert.equal(offer.t, 'signal');
  assert.equal(offer.data.sdp.sdp, 'v=0 host');
  guest.send({ t: 'signal', data: { kind: 'answer', sdp: { type: 'answer', sdp: 'v=0 guest' } } });
  const answer = await host.next();
  assert.equal(answer.data.sdp.sdp, 'v=0 guest');
  guest.send({ t: 'signal', data: { kind: 'ice', candidate: { candidate: 'candidate:1 1 udp 1 1.2.3.4 1 typ host' } } });
  const candidate = await host.next();
  assert.equal(candidate.data.kind, 'ice');
  pass('signaling relays offers, answers and ICE candidates');

  // A third device cannot hijack a paired room
  const intruder = client();
  await intruder.open();
  intruder.send({ t: 'join', token: room.token });
  const busy = await intruder.next();
  assert.equal(busy.t, 'error');
  assert.equal(busy.code, 'busy');
  intruder.close();
  pass('paired room rejects a third device');

  // Unknown tokens are rejected
  const stray = client();
  await stray.open();
  stray.send({ t: 'join', token: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' });
  const notFound = await stray.next();
  assert.equal(notFound.code, 'not_found');
  stray.close();
  pass('unknown pairing token is rejected');

  // Host leaving notifies the guest and destroys the room
  host.close();
  const left = await guest.next();
  assert.equal(left.t, 'peer-left');
  assert.equal(rooms.has(room.token), false);
  pass('host leaving closes the room');

  guest.close();
  console.log(`\n${results.length} signaling checks passed`);
} catch (error) {
  console.error('smoke test failed:', error);
  process.exitCode = 1;
} finally {
  await close();
}
