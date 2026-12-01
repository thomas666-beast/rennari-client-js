const TOKEN_RE = /^[A-Za-z0-9._~-]{32,256}$/;

export function validateConfig(c) {
  const token = c?.token ?? c?.TOKEN_APP;
  if (typeof token !== 'string' || !TOKEN_RE.test(token) || token === 'CHANGE_ME') {
    throw new Error('config.js: set token to a private token (32-256 letters/numbers/._~-)');
  }
  if (typeof c.url !== 'string' || !/^wss?:\/\//.test(c.url)) {
    throw new Error('config.js: url must start with ws:// or wss://');
  }
  const serializer = c.serializer ?? 'msgpack';
  if (serializer !== 'msgpack' && serializer !== 'json') {
    throw new Error('config.js: serializer must be msgpack or json');
  }
  return { url: c.url, token, serializer, headers: c.headers ?? {} };
}
