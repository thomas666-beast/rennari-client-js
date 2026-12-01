# rennari-client-js

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

A JavaScript client for **Rennari** WebSocket servers. It runs in **Node.js** and in **browsers** and gives you:

- named events with JSON-compatible payloads
- namespaces (`client.of('/chat')`)
- acknowledgements with timeout and retry (`await client.emitWithAck(...)`)
- automatic reconnection with exponential backoff and jitter
- session recovery, so messages missed during a short disconnect are replayed
- an offline outbox that holds messages while the client reconnects
- two wire formats: MessagePack (default) and JSON

**Repository:** <https://github.com/thomas666-beast/rennari-client-js>

> **Browsers must use JSON.** Set `serializer: 'json'` in the browser client **and** `serializer: json` in the server settings. Both sides must always use the same serializer. See [Browsers](#browsers).

---

## Table of contents

1. [Quick start](#quick-start)
2. [Install](#install)
3. [Connect from Node.js](#connect-from-nodejs)
4. [Browsers](#browsers)
5. [Authentication](#authentication)
6. [Events, namespaces and acknowledgements](#events-namespaces-and-acknowledgements)
7. [Reconnection and session recovery](#reconnection-and-session-recovery)
8. [Options](#options)
9. [Client API](#client-api)
10. [Wire protocol](#wire-protocol)
11. [Production](#production)
12. [Troubleshooting](#troubleshooting)
13. [Project generator](#project-generator)
14. [Documentation](#documentation)
15. [Testing](#testing)
16. [License](#license)

---

## Quick start

The fastest way to a working client is the project generator:

```sh
npx rennari-client new my-client            # single-file client
npx rennari-client new my-client --app      # one file per event handler

cd my-client
npm install
# edit config.js: set url and token
npm start
```

The generated project already contains working `ping` and `whoami` examples.

## Install

```sh
npm install @thomas57/rennari-client-js ws
```

- The package is an ES module (`"type": "module"`). Use `import`, not `require`.
- `ws` is only needed in **Node.js**. Browsers use their built-in `WebSocket`.
- The package depends on `@msgpack/msgpack` for the MessagePack serializer.

## Connect from Node.js

```js
import { WebSocket } from 'ws';
import { Rennari, setWebSocket } from '@thomas57/rennari-client-js';

// Node.js has no suitable global WebSocket for headers, so register ws once.
setWebSocket(WebSocket);

const client = new Rennari('ws://localhost:3000/ws', {
  serializer: 'msgpack',                          // or 'json'; must match the server
  headers: { 'X-Rennari-App-Token': token },      // Node.js only
});

client.on('connect', () => client.emit('ping', { n: 1 }));
client.on('pong', (payload) => console.log(payload.got.n));

await client.connect();
```

Load `token` from a private config file. Never put it in the URL, an environment variable or a command-line argument, because those leak through logs, process lists and shell history.

## Browsers

A browser has three differences from Node.js. Follow all three.

1. **Use JSON.** The browser client must use `serializer: 'json'`, and the server must be set to `serializer: json` in its settings file. If the two differ, the server cannot decode your first frame and closes the connection with code `4001` or `4002`.
2. **Use the `auth` option, not `headers`.** A browser cannot set custom handshake headers. The `headers` option throws `rennari: headers are not supported in browsers; use the auth option`. The `auth` option sends the app token in the very first message after the socket opens.
3. **Use a bundler.** The package imports `@msgpack/msgpack` by its bare package name. Use a bundler such as Vite or esbuild, or an import map, so the browser can resolve it.

```js
import { Rennari } from '@thomas57/rennari-client-js';

const url = (location.protocol === 'https:' ? 'wss://' : 'ws://')
          + location.host + '/rennari';          // same address as the website

const client = new Rennari(url, {
  serializer: 'json',                            // required in browsers
  auth: () => ({
    app_token: appToken,                         // the server's TOKEN_APP
    token: userToken,                            // optional: the user's own token, passed to auth_cb
  }),
});

client.on('connect', () => console.log('connected'));
client.on('disconnect', ({ code }) => {
  if (code === 4001) console.log('unauthorized: check the tokens and serializer');
});

await client.connect();
client.emit('whoami', {});
client.on('reply', (data) => console.log(data));
```

`auth` may be an object or a function. A function is called on every connection attempt, so a reconnect always sends a fresh value.

> **Security:** Anything in a web page is visible to its users. The app token only proves the client belongs to your application. It does not identify a user. Put real access control in the server's `auth_cb` using each user's own token, and set `allowed_origins` on the server.

## Authentication

Rennari uses two layers.

| Layer | Purpose | How the client sends it |
|---|---|---|
| App token (`TOKEN_APP`) | Proves the client belongs to your application | Node.js: `headers: { 'X-Rennari-App-Token': token }`. Browsers and Node.js: the `auth` option (first message). |
| User identity | Identifies the person | The server's `auth_cb` decides, for example from an `Authorization` header (Node.js) or the `token` field in the `auth` payload (browsers). |

Notes:

- The header value is the **raw token**. It is not a `Bearer` token.
- `auth` sends the first frame on the socket. The event name defaults to `auth` and can be changed with `authEvent`.
- If the server rejects authentication it closes with code **4001**. The client does **not** reconnect after 4001, because retrying a bad token will never succeed.
- If `auth` throws, the client reports an `error`, closes with `4001` and rejects `connect()`.

See [docs/authentication.md](docs/authentication.md) for details.

## Events, namespaces and acknowledgements

### Events

```js
client.on('chat_message', (payload, frame) => { /* ... */ });
client.off('chat_message', handler);   // remove one handler; omit it to remove all
client.emit('chat_message', { text: 'hi' });
```

Event names are 1-64 characters from `A-Za-z0-9_.:-`. Anything else throws `invalid event name`.

The second handler argument is the full decoded frame, which includes the offset (`o`), id and namespace when present.

### Namespaces

```js
const chat = client.of('/chat');
chat.on('message', (data) => console.log(data));
chat.emit('message', { text: 'hello' });
```

Namespace names start with `/` and are at most 64 characters. After a reconnect the client joins every namespace again automatically.

### Acknowledgements

```js
try {
  const result = await client.emitWithAck('save', { id: 7 }, { timeout: 3000, retries: 2 });
  console.log('server confirmed', result);
} catch (error) {
  console.error(error.message);   // "ack timeout for 'save'" or "rennari: disconnected"
}
```

- The client attaches a numeric id and waits for the server's acknowledgement.
- If none arrives within `timeout` ms it sends the frame again, up to `retries` times, using the same id so the server can recognise the repeat.
- After the last retry the promise rejects and the local `ack_timeout` event fires.
- Calling `disconnect()` rejects all pending acknowledgements.

### Local events

These are fired by the client itself, not sent by the server:

| Event | Argument | When |
|---|---|---|
| `connect` | none | The socket is open and authentication was sent. |
| `disconnect` | `{ code, reason }` | The socket closed. |
| `error` | `Error` | A transport, decoding or authentication error. |
| `reconnect_attempt` | `{ attempt, delay }` | A reconnect is scheduled. |
| `reconnect_failed` | none | `reconnectionAttempts` is exhausted. |
| `recovered` | `{ offset }` | A dropped session was resumed. |
| `ack_timeout` | `{ event, payload }` | An acknowledgement ran out of retries. |

## Reconnection and session recovery

When the connection drops and you did not call `disconnect()`, the client reconnects with exponential backoff:

```text
delay = min(reconnectionDelay * 2^(attempt-1), reconnectionDelayMax) +/- jitter
```

- It stops after `reconnectionAttempts` (default: forever) and fires `reconnect_failed`.
- It never reconnects after close code `4001`.
- While disconnected, `emit` calls are queued in an **outbox** of up to `maxOutbox` messages (default 1000) and sent in order after reconnecting. If the outbox is full, `emit` throws `rennari: outbox full`.
- With `reconnection: false`, `emit` throws `rennari: not connected` while offline.

**Recovery.** The server gives each connection a session id and numbers its frames with offsets. The client remembers the session id and the last offset. After a reconnect within `recoveryWindow` (default 2 minutes) it sends `rennari_resume`. If the server still holds the session and the same identity reconnects, it replays the messages that were missed and the client fires `recovered`. If the session expired or was invalidated, the client silently starts a fresh session.

Recovery must be enabled on the server (`recovery: true` in its settings). A resumed session is tied to the authenticated identity, so a different user cannot take it over.

## Options

```js
new Rennari(url, options)
```

| Option | Default | Description |
|---|---|---|
| `serializer` | `'msgpack'` | `'msgpack'` or `'json'`. Must match the server. **Browsers: `'json'`.** |
| `headers` | `null` | Handshake headers. **Node.js only**; throws in browsers. |
| `auth` | `null` | Object or function returning the first-message payload. Works everywhere. |
| `authEvent` | `'auth'` | Event name of the first-message frame. |
| `maxBytes` | `65536` | Largest incoming frame accepted (64 KiB). Larger frames are dropped as `bad frame`. |
| `ackTimeout` | `5000` | Milliseconds to wait for an acknowledgement. |
| `retries` | `3` | Resends after an acknowledgement timeout. |
| `maxOutbox` | `1000` | Messages queued while offline. |
| `reconnection` | `true` | Reconnect automatically. |
| `reconnectionDelay` | `1000` | First reconnect delay in ms. |
| `reconnectionDelayMax` | `5000` | Upper limit for the delay in ms. |
| `reconnectionAttempts` | `Infinity` | Give up after this many attempts. |
| `reconnectionJitter` | `0.5` | Random spread applied to each delay (0 to 1). |
| `recovery` | `true` | Try to resume a dropped session. |
| `recoveryWindow` | `120000` | How long a session may be resumed, in ms. |

## Client API

| Member | Description |
|---|---|
| `connect()` | Opens the connection. Returns a promise that resolves when the socket is open and rejects if it closes or errors before opening. |
| `disconnect(code = 1000, reason)` | Closes on purpose. Stops reconnecting, clears the outbox and rejects pending acknowledgements. |
| `on(event, handler)` / `off(event, handler?)` | Add or remove a handler. Both return the client. |
| `emit(event, payload)` | Send an event. |
| `emitWithAck(event, payload, { timeout, retries })` | Send and wait for the acknowledgement. Returns a promise. |
| `of(name)` | Get a namespace with its own `on`, `off`, `emit` and `emitWithAck`. |
| `connected` | `true` while the socket is open. |
| `sessionId` | Current recovery session id, or `null`. |
| `lastOffset` | Offset of the last frame received, or `-1`. |
| `setWebSocket(WebSocket)` | Register the WebSocket class to use. Needed in Node.js. |

Full reference: [docs/api.md](docs/api.md).

## Wire protocol

Every message is one binary frame in the chosen serializer:

| Field | Meaning |
|---|---|
| `e` | Event name (required). |
| `d` | Payload (required). |
| `id` | Acknowledgement id, a whole number. |
| `o` | Offset used for recovery, a non-negative whole number. |
| `n` | Namespace, omitted for the default `/`. |

JSON frames are UTF-8 text. MessagePack frames are binary. Frames over `maxBytes` and frames with invalid fields are rejected.

Control events used internally: `rennari_session`, `rennari_resume`, `rennari_resumed`, `rennari_resume_failed`, `rennari_nsp`, `rennari_nsp_ok` and `rennari_ack`. Do not use these names for your own events.

Common close codes sent by the server:

| Code | Meaning |
|---|---|
| `4001` | Unauthorized: wrong token, wrong serializer, first-message timeout, or rejected by `auth_cb`. The client does not retry. |
| `4002` | Bad frame. |
| `4003` | Unknown event. |
| `4004` | A server handler failed. |

## Production

- Use `wss://`. Never send tokens over plain `ws://` outside your own machine.
- When the website and Rennari share one address, serve Rennari on its own path such as `/rennari` and let the reverse proxy forward WebSocket upgrades there. Build the browser URL from `location.host` so it works in every environment.
- Set `allowed_origins` on the server to your site's origin.
- Rotate `TOKEN_APP` by changing it on the server and every client.
- Keep tokens out of source control. The generated `.gitignore` already excludes the settings files.

## Troubleshooting

| Symptom | Likely cause |
|---|---|
| `rennari: headers are not supported in browsers` | You passed `headers` in a browser. Use `auth`. |
| Close code `4001` straight after connecting | Wrong `app_token`, serializer mismatch, `auth_cb` rejected the user, or the first message was late. |
| `bad frame` errors | The client and server use different serializers, or a frame exceeds `maxBytes`. |
| `no WebSocket implementation available` | In Node.js, install `ws` and call `setWebSocket(WebSocket)` before connecting. |
| Connection closes after about 60 seconds of silence | A proxy idle timeout. Raise the proxy timeout or send periodic traffic. |
| `rennari: outbox full` | More than `maxOutbox` messages were queued while offline. |
| Browser cannot resolve `@msgpack/msgpack` | Use a bundler or an import map. |

More in [docs/troubleshooting.md](docs/troubleshooting.md).

## Project generator

```sh
rennari-client new <name> [--lite | --app] [--client-path <dir>]
```

The generator refuses a non-empty folder and never accepts a token on the command line.

## Documentation

- [Getting started](docs/getting-started.md)
- [Concepts](docs/concepts.md)
- [API reference](docs/api.md)
- [Authentication](docs/authentication.md)
- [Troubleshooting](docs/troubleshooting.md)
- [Testing and compatibility](docs/testing.md)

Source code and issues: <https://github.com/thomas666-beast/rennari-client-js>

## Testing

```sh
npm test
```

Integration tests need the Perl implementation of the server:

```sh
RENNARI_PERL_DIR=/path/to/perl npm test
```

See [docs/testing.md](docs/testing.md).

## License

[MIT](LICENSE)
