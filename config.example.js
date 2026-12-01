// config.example.js (Node)
export default {
  url: 'ws://127.0.0.1:3000/ws',
  token: 'change-me',        // Node only: sent as a Bearer header
  serializer: 'msgpack',     // must match the server: 'msgpack' or 'json'
};
