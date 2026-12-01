export default {
  event: 'reply',
  handle(payload) {
    if (!payload || typeof payload !== 'object') return;
    if ('error' in payload) { console.log(`server error: ${payload.error ?? 'unknown'}`); return; }
    if ('name' in payload) { console.log(`reply: user_id=${payload.user_id ?? '-'} name=${payload.name ?? '-'}`); return; }
    if ('joined' in payload) { console.log(`joined room: ${payload.joined}`); return; }
    console.log('Reply received');
  },
};
