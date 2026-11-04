import { Rennari } from '../src/rennari.js';

const PORT = process.argv[2];
if (!PORT) {
  console.error('usage: node examples/node.mjs <port>');
  process.exit(1);
}

const url = `ws://127.0.0.1:${PORT}/ws`;
const client = new Rennari(url, { ackTimeout: 3000, retries: 2 });

client.on('connect', () => console.log('connect'));
client.on('disconnect', (d) => console.log('disconnect', d.code));
client.on('error', (e) => console.log('error', e.message));
client.on('echo_back', (p) => console.log('echo_back', JSON.stringify(p)));

const chat = client.of('/chat');
chat.on('hello_back', (p) => console.log('/chat hello_back', JSON.stringify(p)));

await client.connect();
await new Promise((r) => setTimeout(r, 200));
console.log('connected, session =', client.sessionId);
const firstSession = client.sessionId;

client.emit('echo', { text: 'from node' });
chat.emit('hello', { n: 1 });

const ack = await client.emitWithAck('echo', { acked: true });
console.log('ack', JSON.stringify(ack));

// force a disconnect and let auto-reconnect restore the session
client._transport.close(1006, 'simulate');
await new Promise((r) => setTimeout(r, 500));
console.log('after reconnect: connected =', client.connected,
            'session =', client.sessionId,
            'same =', client.sessionId === firstSession);

client.disconnect();
process.exit(0);

