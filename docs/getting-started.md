# Getting started

## Install

    npm install @thomas57/rennari-client-js ws

`ws` is needed in Node.js only. Browsers have a built-in WebSocket.

## First connection (Node.js)

    import { WebSocket } from 'ws';
    import { Rennari, setWebSocket } from '@thomas57/rennari-client-js';

    setWebSocket(WebSocket);

    const client = new Rennari('ws://localhost:3000/ws', {
      serializer: 'msgpack',
      headers: { 'X-Rennari-App-Token': token },
    });

    client.on('connect', () => client.emit('ping', { n: 1 }));
    client.on('pong', (payload) => console.log(payload.got.n));
    client.on('error', (err) => console.error(err.message ?? err));

    await client.connect();

Load `token` from a private config file. Never put it in the URL, an environment variable or a command-line argument.

## Using the generator

    rennari-client new my-client           # single file
    rennari-client new my-client --app     # one file per event handler

The generated project contains a private `config.js` (mode 600) where you set `url`, `token` and `serializer`.

## Next steps

Read [Concepts](concepts.md), then the [API reference](api.md).
