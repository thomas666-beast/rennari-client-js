# Authentication

There are two methods. Use the one your server supports.

## Header (Node.js only)

    new Rennari(url, { headers: { 'X-Rennari-App-Token': token } });

The header is exactly `X-Rennari-App-Token: <raw token>`. It is not a Bearer token. The `ws` package sends it during the handshake. In a browser, `headers` throws `headers are not supported in browsers; use the auth option`.

## First message (Node.js and browsers)

    new Rennari(url, { auth: () => ({ token }) });

The client sends one frame (event `authEvent`, default `auth`) before anything else on the socket. **Unverified:** the server-side handling of this frame is not part of the client source, so check that your server implements it.

## Rejected connections

If the server closes with code 4001 (unauthorized), the client fires `disconnect` and does not reconnect.

## Token handling

- 32 to 256 characters from `A-Za-z0-9._~-`, and not `CHANGE_ME`.
- Keep it in a private config file with mode 600, excluded from version control.
- Never put it in the URL, environment variables or command-line arguments.
- Use `wss://` anywhere outside local development.
