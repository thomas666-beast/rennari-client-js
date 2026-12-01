import config from './config.js';
import { validateConfig } from './lib/config.mjs';
import { createClient } from './lib/connect.mjs';
import handlers from './handlers/index.mjs';

let settings;
try {
  settings = validateConfig(config);
} catch (e) {
  console.error(e.message);
  process.exit(2);
}

const client = createClient(settings);

for (const h of handlers) {
  client.on(h.event, (payload, frame) => h.handle(payload, client, frame));
}

let stopped = false;
let status = 0;

function stop(error) {
  if (stopped) return;
  stopped = true;
  if (error) { console.error(error); status = 1; }
  client.disconnect();
  process.exitCode = status;
  setTimeout(() => process.exit(status), 500);
}

client.on('error', (error) => stop(error?.message ?? error?.error?.message ?? 'connection failed'));
client.on('disconnect', () => { console.log('Disconnected'); stop(); });

process.once('SIGINT', () => stop());
process.once('SIGTERM', () => stop());

try {
  await client.connect();
} catch {
  stop();
}
