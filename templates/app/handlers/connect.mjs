export default {
  event: 'connect',
  handle(_payload, client) {
    console.log('Connected');
    client.emit('ping', { n: 1 });
    client.emit('whoami', {});
    // client.emit('join_room', { room: 'lobby' });
  },
};
