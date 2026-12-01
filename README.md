# rennari-client-js

A JavaScript client for Rennari servers: events, namespaces, acknowledgements, automatic reconnection with session recovery, MessagePack or JSON. Runs in Node.js and browsers.

## Quick start

    npx rennari-client new my-client            # single-file client
    npx rennari-client new my-client --app      # one file per event handler

    cd my-client
    npm install
    # edit config.js: set url and token
    npm start

## Install

    npm install @thomas57/rennari-client-js ws

`ws` is only needed in Node.js.

## Connect (Node.js)

    import { WebSocket } from 'ws';
    import { Rennari, setWebSocket } from '@thomas57/rennari-client-js';

    setWebSocket(WebSocket);

    const client = new Rennari('ws://localhost:3000/ws', {
      serializer: 'msgpack',
      headers: { 'X-Rennari-App-Token': token },
    });

    client.on('connect', () => client.emit('ping', { n: 1 }));
    client.on('pong', (payload) => console.log(payload.got.n));

    await client.connect();

Load `token` from a private config file. Never put it in the URL, an environment variable or a command-line argument.

## Authentication

- **Node.js:** the `headers` option sends `X-Rennari-App-Token: <raw token>` during the handshake. It is not a Bearer token.
- **Browsers and Node.js:** the `auth` option sends a first-message frame instead. Browsers cannot set custom headers.

See [docs/authentication.md](docs/authentication.md).

## Features

- Namespaces: `client.of('/chat')`
- Acknowledgements: `await client.emitWithAck(event, payload)`
- Reconnection with exponential backoff and jitter
- Session recovery after a dropped connection
- Offline outbox while reconnecting

## Documentation

- [Getting started](docs/getting-started.md)
- [Concepts](docs/concepts.md)
- [API reference](docs/api.md)
- [Authentication](docs/authentication.md)
- [Troubleshooting](docs/troubleshooting.md)
- [Testing and compatibility](docs/testing.md)

## Project generator

    rennari-client new <name> [--lite | --app] [--client-path <dir>]

The generator refuses a non-empty folder and never accepts a token on the command line.

## Testing

    npm test

Integration tests need the Perl implementation: `RENNARI_PERL_DIR=/path/to/perl npm test`. See [docs/testing.md](docs/testing.md).

## License

TODO: add your license.
