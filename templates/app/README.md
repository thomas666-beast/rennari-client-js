# {{name}}

A Rennari client with one file per event handler.

1. npm install
2. Edit config.js: set url and token. The token must match the server.
3. npm start

## Adding an event handler

1. Create handlers/my_event.mjs:

       export default {
         event: 'my_event',
         handle(payload, client) {
           console.log('got', payload);
         },
       };

2. Add it to the list in handlers/index.mjs.

Handlers receive (payload, client, frame). To send something, call
client.emit('event_name', { ... }).

## Layout

- client.mjs        starts the client and handles shutdown
- lib/config.mjs    checks config.js
- lib/connect.mjs   creates the client and sends the token header
- handlers/         one file per event

Never put the token in the URL, in an environment variable, or on the command line.
The token header only works in Node. Browsers cannot set it.
