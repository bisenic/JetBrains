/**
 * Fake big screen: connects as `role=screen` and logs every message.
 * Use it to test the server and the phones until the Godot screen (T5) is ready.
 *
 *   pnpm screen:echo                       -> ws://127.0.0.1:3000
 *   pnpm screen:echo ws://192.168.1.20:3000
 */
import { connect, type ScreenToServer, type ServerToScreen } from '@sb/shared';

const origin = process.argv[2] ?? `ws://127.0.0.1:${process.env.PORT ?? 3000}`;
const stamp = (): string => new Date().toISOString().slice(11, 23);

const socket = connect<ServerToScreen, ScreenToServer>('screen', { origin });

console.log(`${stamp()} [screen] connecting to ${origin}`);
socket.onStatus((status) => console.log(`${stamp()} [screen] ${status}`));
socket.onAny((event, data) => console.log(`${stamp()} <- ${event} ${JSON.stringify(data ?? {})}`));

process.on('SIGINT', () => {
  socket.close();
  process.exit(0);
});
