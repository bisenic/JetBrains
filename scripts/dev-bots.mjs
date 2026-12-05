/**
 * Two throwaway bots that join, pick, walk at each other, draw and tap FIRE, so the server and
 * the big screen can be tested without phones. Not the real load test: that is T12 (scripts/bots.ts).
 *
 *   pnpm bots                          -> ws://127.0.0.1:3000, runs until Ctrl+C
 *   pnpm bots ws://192.168.1.20:3000 30   -> other server, stop after 30 s and print a summary
 */
const origin = process.argv[2] ?? `ws://127.0.0.1:${process.env.PORT ?? 3000}`;
const seconds = Number(process.argv[3] ?? 0);
const GLYPH = { strokes: [[0, 128, 64, 0, 128, 128, 192, 255, 255, 128]] };

const counts = {};
const bump = (key) => (counts[key] = (counts[key] ?? 0) + 1);
let snapshot;

// The bots read positions from the screen feed, like a player watching the TV.
const screen = new WebSocket(`${origin}/ws?role=screen`);
screen.onmessage = (event) => {
  const message = JSON.parse(event.data);
  bump(`screen:${message.t}`);
  if (message.t === 'snapshot') snapshot = message.d;
  if (message.t === 'ping') screen.send('{"t":"pong"}');
};

function bot(name, pickLast) {
  const ws = new WebSocket(`${origin}/ws?role=phone`);
  const send = (t, d) => ws.readyState === 1 && ws.send(JSON.stringify({ t, d }));
  let id;
  let loaded = 0;
  ws.onopen = () => send('join', { name });
  ws.onmessage = (event) => {
    const message = JSON.parse(event.data);
    bump(`phone:${message.t}`);
    if (message.t === 'ping') send('pong');
    if (message.t === 'welcome') id = message.d.id;
    if (message.t === 'me') loaded = message.d.loaded.length;
    if (message.t === 'offer') {
      const { characters } = message.d;
      setTimeout(() => send('pickCharacter', { id: characters[pickLast ? characters.length - 1 : 0] }), 300);
    }
  };
  setInterval(() => {
    const me = snapshot?.players.find((p) => p.id === id);
    const other = snapshot?.players.find((p) => p.id !== id && p.state !== 'dead');
    if (!me || !other) return;
    const dx = other.x - me.x;
    const dz = other.z - me.z;
    const distance = Math.hypot(dx, dz) || 1;
    const forward = distance > 3 ? 1 : 0.01; // keep facing the enemy without walking into it
    send('input', { x: (dx / distance) * forward, y: (dz / distance) * forward });
  }, 50);
  setInterval(() => loaded === 0 && send('draw', { glyph: GLYPH, localScore: 60 + Math.floor(Math.random() * 41) }), 600);
  setInterval(() => {
    send('fireDown', {});
    send('fireUp', {});
  }, 500);
}

bot('Bot A', false);
bot('Bot B', true);
console.log(`bots playing on ${origin}${seconds ? ` for ${seconds} s` : ' (Ctrl+C to stop)'}`);

if (seconds > 0) {
  setTimeout(() => {
    console.log(JSON.stringify(counts, null, 1));
    console.log((snapshot?.players ?? []).map((p) => `${p.character} hp ${p.hp} ${p.state}`).join(' | '));
    process.exit(0);
  }, seconds * 1000);
}
