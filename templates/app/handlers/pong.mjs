export default {
  event: 'pong',
  handle(payload) {
    if (!payload || typeof payload !== 'object') return;
    if (!payload.got || typeof payload.got !== 'object') return;
    console.log(`pong: ${payload.got.n ?? '?'}`);
  },
};
