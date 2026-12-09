import express from 'express';
import QRCode from 'qrcode';
import { WebSocketServer } from 'ws';
import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const DIST = path.join(ROOT, 'dist');

const ROOM_TTL_MS = 30 * 60 * 1000;
const MAX_PAYLOAD = 256 * 1024;
const RATE_WINDOW_MS = 10_000;
const RATE_MAX_MESSAGES = 400;
const HEARTBEAT_MS = 30_000;

/** ICE configuration shared with both peers. TURN is optional but required for strict NATs. */
function iceServers() {
  const servers = [
    {
      urls: [
        'stun:stun.l.google.com:19302',
        'stun:stun1.l.google.com:19302',
        'stun:stun.cloudflare.com:3478',
      ],
    },
  ];
  const turnUrl = process.env.TURN_URL;
  if (turnUrl) {
    servers.push({
      urls: turnUrl,
      username: process.env.TURN_USERNAME ?? '',
      credential: process.env.TURN_CREDENTIAL ?? '',
    });
  }
  return servers;
}

const CAPABILITY_KEYS = ['screen', 'control', 'files', 'clipboard', 'camera', 'mic', 'device', 'actions'];

function sanitizeCaps(input) {
  const caps = {};
  for (const key of CAPABILITY_KEYS) caps[key] = Boolean(input && input[key]);
  return caps;
}

function sanitizeDevice(input) {
  const text = (value) => (typeof value === 'string' ? value.slice(0, 120) : '');
  const source = input && typeof input === 'object' ? input : {};
  return {
    name: text(source.name),
    platform: text(source.platform),
    browser: text(source.browser),
    screen: text(source.screen),
    language: text(source.language),
    timezone: text(source.timezone),
  };
}

function createToken() {
  return randomBytes(24).toString('base64url');
}

function parseToken(value) {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{16,64}$/.test(value) ? value : null;
}

function send(socket, message) {
  if (socket && socket.readyState === socket.OPEN) {
    socket.send(JSON.stringify(message));
  }
}

function peerOf(room, socket) {
  if (!room) return null;
  if (room.host === socket) return room.guest;
  if (room.guest === socket) return room.host;
  return null;
}

export function createAppServer() {
  const app = express();
  const rooms = new Map();
  const startedAt = Date.now();

  app.disable('x-powered-by');
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader(
      'Permissions-Policy',
      'camera=(self), microphone=(self), display-capture=(self), fullscreen=(self)',
    );
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    res.setHeader(
      'Content-Security-Policy',
      [
        "default-src 'self'",
        "img-src 'self' data: blob:",
        "media-src 'self' blob:",
        "script-src 'self'",
        "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
        "font-src 'self' data: https://fonts.gstatic.com",
        "connect-src 'self' ws: wss:",
        "frame-ancestors 'self'",
        "base-uri 'self'",
        "form-action 'self'",
      ].join('; '),
    );
    if (req.path.startsWith('/api/')) res.setHeader('Cache-Control', 'no-store');
    next();
  });

  app.get('/api/health', (_req, res) => {
    let waiting = 0;
    let paired = 0;
    for (const room of rooms.values()) {
      if (room.guest) paired += 1;
      else waiting += 1;
    }
    res.json({
      ok: true,
      service: 'phone-connect',
      rooms: rooms.size,
      waiting,
      paired,
      uptimeSeconds: Math.round((Date.now() - startedAt) / 1000),
    });
  });

  app.get('/api/qr', async (req, res) => {
  const data = String(req.query.data ?? '').slice(0, 512);
  if (!data) {
    res.status(400).json({ error: 'data_required' });
    return;
  }
  try {
    const svg = await QRCode.toString(data, {
      type: 'svg',
      margin: 1,
      width: 320,
      errorCorrectionLevel: 'M',
      color: { dark: '#03050f', light: '#ffffff' },
    });
    res.set('Cache-Control', 'no-store').type('image/svg+xml').send(svg);
  } catch {
    res.status(500).json({ error: 'qr_failed' });
  }
});

app.get('/api/ice', (_req, res) => {
    res.json({ iceServers: iceServers(), ttlSeconds: 600 });
  });

  app.use(
    express.static(DIST, {
      index: false,
      maxAge: '1h',
      setHeaders(res, filePath) {
        if (filePath.endsWith('index.html')) res.setHeader('Cache-Control', 'no-cache');
      },
    }),
  );

  // SPA fallback: client-side routes such as /join and /session.
  app.use((req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    if (!req.accepts('html')) return next();
    const indexFile = path.join(DIST, 'index.html');
    if (!fs.existsSync(indexFile)) {
      return res
        .status(503)
        .type('text/plain')
        .send('Client build not found. Run "npm run build" before starting the server.');
    }
    res.setHeader('Cache-Control', 'no-cache');
    return res.sendFile(indexFile);
  });

  const server = createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws', maxPayload: MAX_PAYLOAD });

  function notifyPeer(socket, message) {
    const room = rooms.get(socket.state?.token);
    send(peerOf(room, socket), message);
  }

  function dropSocket(socket) {
    const state = socket.state;
    if (!state?.token) return;
    const room = rooms.get(state.token);
    socket.state = { ...state, token: null };
    if (!room) return;

    if (state.role === 'host') {
      send(room.guest, { t: 'peer-left' });
      rooms.delete(room.token);
    } else if (state.role === 'guest' && room.guest === socket) {
      room.guest = null;
      send(room.host, { t: 'peer-left' });
    }
  }

  wss.on('connection', (socket) => {
    socket.state = { token: null, role: null, alive: true, windowStart: Date.now(), count: 0 };

    socket.on('pong', () => {
      if (socket.state) socket.state.alive = true;
    });

    socket.on('message', (raw) => {
      const state = socket.state;
      if (!state) return;

      const now = Date.now();
      if (now - state.windowStart > RATE_WINDOW_MS) {
        state.windowStart = now;
        state.count = 0;
      }
      state.count += 1;
      if (state.count > RATE_MAX_MESSAGES) {
        send(socket, { t: 'error', code: 'rate_limited', message: 'Too many messages.' });
        socket.close(1008, 'rate limited');
        return;
      }

      let message;
      try {
        message = JSON.parse(typeof raw === 'string' ? raw : raw.toString('utf8'));
      } catch {
        send(socket, { t: 'error', code: 'bad_message', message: 'Malformed message.' });
        return;
      }
      if (!message || typeof message.t !== 'string') return;

      switch (message.t) {
        case 'create': {
          if (state.token) {
            send(socket, { t: 'error', code: 'already_in_room', message: 'This socket already hosts a room.' });
            return;
          }
          let token = createToken();
          while (rooms.has(token)) token = createToken();
          const expiresAt = Date.now() + ROOM_TTL_MS;
          rooms.set(token, { token, host: socket, guest: null, createdAt: Date.now(), expiresAt });
          socket.state = { ...state, token, role: 'host' };
          send(socket, { t: 'room', token, expiresAt });
          break;
        }

        case 'join': {
          const token = parseToken(message.token);
          if (!token) {
            send(socket, { t: 'error', code: 'invalid_token', message: 'That pairing code is not valid.' });
            return;
          }
          const room = rooms.get(token);
          if (!room) {
            send(socket, { t: 'error', code: 'not_found', message: 'This pairing link is unknown or has ended.' });
            return;
          }
          if (room.expiresAt < Date.now()) {
            rooms.delete(token);
            send(socket, { t: 'error', code: 'expired', message: 'This pairing link has expired.' });
            return;
          }
          if (room.guest) {
            send(socket, { t: 'error', code: 'busy', message: 'Another device already joined this session.' });
            return;
          }
          room.guest = socket;
          socket.state = { ...state, token, role: 'guest' };
          send(socket, { t: 'joined', role: 'guest' });
          send(room.host, {
            t: 'peer-joined',
            guest: { caps: sanitizeCaps(message.caps), device: sanitizeDevice(message.device) },
          });
          break;
        }

        case 'approve': {
          const room = rooms.get(state.token);
          if (!room || state.role !== 'host' || !room.guest) {
            send(socket, { t: 'error', code: 'not_paired', message: 'No device is waiting for approval.' });
            return;
          }
          send(room.guest, { t: 'approved', caps: sanitizeCaps(message.caps) });
          break;
        }

        case 'deny': {
          const room = rooms.get(state.token);
          if (!room || state.role !== 'host' || !room.guest) return;
          const reason = typeof message.reason === 'string' ? message.reason.slice(0, 200) : '';
          send(room.guest, { t: 'denied', reason });
          break;
        }

        case 'signal': {
          const room = rooms.get(state.token);
          if (!room || !room.guest) {
            send(socket, { t: 'error', code: 'not_paired', message: 'No connected peer to signal.' });
            return;
          }
          if (message.data === undefined) return;
          send(peerOf(room, socket), { t: 'signal', data: message.data });
          break;
        }

        case 'leave': {
          dropSocket(socket);
          break;
        }

        case 'ping': {
          send(socket, { t: 'pong' });
          break;
        }

        default:
          break;
      }
    });

    socket.on('close', () => dropSocket(socket));
    socket.on('error', () => dropSocket(socket));
  });

  const heartbeat = setInterval(() => {
    for (const socket of wss.clients) {
      if (!socket.state?.alive) {
        socket.terminate();
        continue;
      }
      socket.state.alive = false;
      try {
        socket.ping();
      } catch {
        socket.terminate();
      }
    }
  }, HEARTBEAT_MS);

  const sweeper = setInterval(() => {
    const now = Date.now();
    for (const room of [...rooms.values()]) {
      if (!room.guest && now > room.expiresAt) {
        rooms.delete(room.token);
        send(room.host, { t: 'expired' });
      }
    }
  }, 60_000);

  function close() {
    clearInterval(heartbeat);
    clearInterval(sweeper);
    for (const socket of wss.clients) socket.terminate();
    return new Promise((resolve) => server.close(resolve));
  }

  return { app, server, wss, rooms, close };
}

const isEntryPoint = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isEntryPoint) {
  const port = Number(process.env.PORT ?? 3000);
  const host = '0.0.0.0';
  const { server } = createAppServer();
  server.listen(port, host, () => {
    console.log(`PHONE CONNECT listening on http://${host}:${port}`);
  });
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.on(signal, () => {
      server.close(() => process.exit(0));
      setTimeout(() => process.exit(0), 5000).unref();
    });
  }
}
