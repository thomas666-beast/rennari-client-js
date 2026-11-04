import { encode as mpEncode, decode as mpDecode } from '@msgpack/msgpack';

export function resolveSerializer(name) {
  const s = name ?? 'msgpack';
  if (s === 'msgpack') return msgpackSerializer;
  if (s === 'json') return jsonSerializer;
  throw new Error(`unsupported serializer '${s}'`);
}

export const msgpackSerializer = {
  name: 'msgpack',
  encode(frame) {
    return mpEncode(frame);
  },
  decode(bytes) {
    return mpDecode(bytes);
  },
};

export const jsonSerializer = {
  name: 'json',
  encode(frame) {
    return new TextEncoder().encode(JSON.stringify(frame));
  },
  decode(bytes) {
    return JSON.parse(new TextDecoder().decode(bytes));
  },
};
