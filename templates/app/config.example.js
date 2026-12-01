export default {
  url: 'ws://127.0.0.1:3000/ws',
  token: 'CHANGE_ME', // private token, 32-256 chars of A-Za-z0-9._~-; must match the server
  serializer: 'msgpack', // must match the server: 'msgpack' or 'json'
  // headers: { Authorization: `Bearer ${userToken}` }, // optional user auth
};
