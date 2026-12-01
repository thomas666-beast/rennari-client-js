# API reference

## Exports

    import { Rennari, setWebSocket, VERSION } from '@thomas57/rennari-client-js';

`Rennari` is also the default export. `setWebSocket(ctor)` sets `globalThis.WebSocket`; call it in Node.js with the `ws` class.

## new Rennari(url, options)

| Option | Default | Meaning |
|---|---|---|
| `serializer` | `'msgpack'` | `'msgpack'` or `'json'`. Must match the server. |
| `maxBytes` | `65536` | Maximum frame size accepted. |
| `ackTimeout` | `5000` | Milliseconds to wait for each acknowledgement. |
| `retries` | `3` | Resends after an acknowledgement timeout. |
| `headers` | `null` | Extra handshake headers. Node.js only. Throws in a browser. |
| `auth` | `null` | First-message auth: a payload, or a function returning one. Works everywhere. |
| `authEvent` | `'auth'` | Event name used for the auth frame. |
| `maxOutbox` | `1000` | Maximum queued sends while disconnected. |
| `reconnection` | `true` | Reconnect automatically. |
| `reconnectionDelay` | `1000` | Base delay in ms; doubles each attempt. |
| `reconnectionDelayMax` | `5000` | Maximum delay in ms. |
| `reconnectionAttempts` | `Infinity` | Attempts before `reconnect_failed`. |
| `reconnectionJitter` | `0.5` | Random spread applied to the delay (0 to 1). |
| `recovery` | `true` | Resume the session after reconnecting. |
| `recoveryWindow` | `120000` | Milliseconds a session stays resumable. |

## Methods

| Method | Description |
|---|---|
| `connect()` | Opens the connection. Returns a Promise that resolves on open and rejects if the connection closes or errors before opening. |
| `disconnect(code = 1000, reason = 'client_disconnect')` | Closes the connection, stops reconnecting, clears the outbox and rejects pending acknowledgements. |
| `on(event, cb)` / `off(event, cb)` | Add or remove a handler on the default namespace. `off(event)` without `cb` removes all handlers for the event. Both return the client. |
| `emit(event, payload)` | Sends an event. Returns nothing. Queues if disconnected and reconnection is on. |
| `emitWithAck(event, payload, { timeout, retries })` | Sends and returns a Promise that resolves with the server's reply payload. |
| `of(name)` | Returns the namespace object for `name`, creating it if needed. |

## Properties

`connected` (boolean), `sessionId` (string or null), `lastOffset` (number, -1 if none).

## Namespace object

`name`, `on`, `off`, `emit`, `emitWithAck`, with the same signatures as on the client.

## Handlers

Server events call `cb(payload, frame)`. Errors thrown in a handler are logged and do not stop other handlers.

## Local events

These never go over the wire. They fire on the default namespace.

| Event | Argument |
|---|---|
| `connect` | none |
| `disconnect` | `{ code, reason }` |
| `error` | an `Error` or the transport error event |
| `ack_timeout` | `{ event, payload }` |
| `reconnect_attempt` | `{ attempt, delay }` |
| `reconnect_failed` | none |
| `recovered` | `{ offset }` |

## Errors thrown

`invalid event name`, `handler must be a function`, `rennari: not connected`, `rennari: outbox full`, `rennari: disconnected`, `ack timeout for '<event>'`, `unsupported serializer`.
