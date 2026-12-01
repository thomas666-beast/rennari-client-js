# {{name}}

A small Rennari client.

1. npm install
2. Edit config.js: set url and token. The token must match the server.
3. npm start

Edit client.mjs to change what happens on connect and to add event handlers.

Never put the token in the URL, in an environment variable, or on the command line.
This client sends it in the X-Rennari-App-Token header, which only works in Node.
Browsers cannot set that header.
