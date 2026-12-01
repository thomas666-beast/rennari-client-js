# Troubleshooting

| Symptom | Likely cause |
|---|---|
| `no WebSocket implementation available` | In Node.js, install `ws` and call `setWebSocket(WebSocket)` before connecting. |
| `headers are not supported in browsers` | Use the `auth` option instead of `headers`. |
| Closed immediately, no reconnect | The server closed with 4001: wrong or missing token. |
| Connects, then garbage or `bad frame` | `serializer` does not match the server, or a frame exceeds `maxBytes`. |
| `rennari: not connected` | Sending before `connect()` resolved, with `reconnection: false`. |
| `rennari: outbox full` | More than `maxOutbox` sends queued while offline. |
| `ack timeout for '<event>'` | The server never replied with `rennari_ack`, or the event has no acknowledging handler. |
| `invalid event name` | Names must match `^[A-Za-z0-9_.:-]{1,64}$`. |
| Reconnects forever | Set `reconnectionAttempts`, and watch `reconnect_attempt` and `reconnect_failed`. |
