# Concepts

## Events

Messages are named events with a payload. Event names match `^[A-Za-z0-9_.:-]{1,64}$`. An invalid name throws when you register a handler or send.

## Frames

Each message is a frame with these fields:

| Field | Meaning |
|---|---|
| `e` | Event name |
| `d` | Payload |
| `id` | Acknowledgement id (digits only, up to 20) |
| `o` | Offset, used for recovery |
| `n` | Namespace (omitted for `/`) |

The maximum accepted frame size is 64 KiB by default (`maxBytes`).

## Serializers

`msgpack` (default) or `json`. It must match the server. Anything else throws `unsupported serializer`.

## Namespaces

Namespaces multiplex separate channels over one connection. Names start with `/` and match `^/[A-Za-z0-9_.:/-]{0,63}$`. The default namespace is `/`. Use `client.of('/chat')` to get a namespace object with its own `on`, `off`, `emit` and `emitWithAck`. After each (re)connect the client announces every non-default namespace to the server with a `rennari_nsp` frame.

## Acknowledgements

`emitWithAck` sends an event with an id and returns a Promise. The server replies with a `rennari_ack` frame carrying that id. If no reply comes within `timeout`, the client resends, up to `retries` times, then fires `ack_timeout` and rejects the Promise. Pending acknowledgements are rejected on `disconnect()`.

## Reconnection

With `reconnection` on (the default), the client reconnects after an unexpected close using exponential backoff with jitter. It does not reconnect after a deliberate `disconnect()` or after close code 4001 (unauthorized). While disconnected, sends are queued in an outbox (up to `maxOutbox`) and flushed on reconnect. With `reconnection: false`, sending while disconnected throws `not connected`.

## Recovery

With `recovery` on (the default), the server sends a `rennari_session` frame with a session id. After a reconnect within `recoveryWindow`, the client sends `rennari_resume` with the session id and last offset. The server answers with `rennari_resumed` (client fires `recovered`) or `rennari_resume_failed` (client drops the session and starts fresh).

Reserved internal events: `rennari_session`, `rennari_resume`, `rennari_resumed`, `rennari_resume_failed`, `rennari_nsp`, `rennari_nsp_ok`, `rennari_ack`. Do not use them for your own events.
