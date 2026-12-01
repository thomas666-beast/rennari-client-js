import { WebSocket } from 'ws';
import { Rennari, setWebSocket } from '@thomas57/rennari-client-js';

export function createClient(settings) {
  setWebSocket(WebSocket);
  return new Rennari(settings.url, {
    serializer: settings.serializer,
    headers: { ...settings.headers, 'X-Rennari-App-Token': settings.token },
    reconnection: false,
    recovery: false,
  });
}
