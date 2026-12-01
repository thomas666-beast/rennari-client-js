import { WebSocket } from 'ws';
import { Rennari, setWebSocket } from '../src/rennari.js';
import config from '../config.js';

const TOKEN_RE = /^[A-Za-z0-9._~-]{32,256}$/;

function validateConfig(c) {
  const token = c?.token ?? c?.TOKEN_APP;
  if (typeof token !== 'string' || !TOKEN_RE.test(token) || token === 'CHANGE_ME') {
    throw new Error('config.js: set token to a private token (32-256 letters/numbers/._~-)');
  }
  if (typeof c.url !== 'string' || !/^wss?:\/\//.test(c.url)) {
    throw new Error('config.js: url must start with ws:// or wss://');
  }
  const serializer = c.serializer ?? 'msgpack';
  if (serializer !== 'msgpack' && serializer !== 'json') {
    throw new Error('config.js: serializer must be msgpack or json');
  }
  return { url: c.url, token, serializer, headers: c.headers ?? {} };
}

let settings;
try {
  settings = validateConfig(config);
} catch (e) {
  console.error(e.message);
  process.exit(2);
}

// The header is attached at the WebSocket constructor, so this works with
// any Transport implementation.
class RennariWebSocket extends WebSocket {
  constructor(url) {
    super(url, {
      headers: {
        ...settings.headers,                      // optional user-auth headers
        'X-Rennari-App-Token': settings.token,    // must come last
      },
      handshakeTimeout: 5000,
    });
  }
}

setWebSocket(RennariWebSocket);

const client = new Rennari(settings.url, {
  serializer: settings.serializer,
  reconnection: false,
  recovery: false,
});

let stopped = false;
let status = 0;

function stop(error) {
  if (stopped) return;
  stopped = true;
  if (error) {
    console.error(error);
    status = 1;
  }
  client.disconnect();
  process.exitCode = status;
  setTimeout(() => process.exit(status), 500);
}

client.on('connect', () => {
  console.log('Connected');
  client.emit('ping', { n: 1 });
  client.emit('whoami', {});
  // To try the optional room example on the server:
  // client.emit('join_room', { room: 'lobby' });
});

client.on('pong', (payload) => {
  if (!payload || typeof payload !== 'object') return;
  if (!payload.got || typeof payload.got !== 'object') return;
  console.log(`pong: ${payload.got.n ?? '?'}`);
});

client.on('reply', (payload) => {
  if (!payload || typeof payload !== 'object') return;

  if ('error' in payload) {
    console.log(`server error: ${payload.error ?? 'unknown'}`);
    return;
  }
  if ('name' in payload) {
    console.log(`reply: user_id=${payload.user_id ?? '-'} name=${payload.name ?? '-'}`);
    return;
  }
  if ('joined' in payload) {
    console.log(`joined room: ${payload.joined}`);
    return;
  }
  console.log('Reply received');
});

// Add your own incoming event handlers here:
// client.on('your_event', (payload) => { /* ... */ });

client.on('error', (error) => {
  stop(error?.message ?? error?.error?.message ?? 'connection failed');
});

client.on('disconnect', () => {
  console.log('Disconnected');
  stop();
});

process.once('SIGINT', () => stop());
process.once('SIGTERM', () => stop());

try {
  await client.connect();
} catch {
  stop(); // the error handler has already reported the reason
}
