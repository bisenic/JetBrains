import { Ev, type GameData, type PhoneToServer } from '@sb/shared';
import { isPhoneEvent, parsePhone, phoneSchemas, type PhoneEvent } from '@sb/shared/validate';
import type { Client, Hub } from '../hub';
import type { Scorer } from '../scorer';
import { Game, TICK_MS } from './game';

/**
 * The clock is polled several times per tick; `Game.tick` itself steps the simulation only when a full
 * 50 ms has passed. A plain `setInterval(50)` fires every ~62 ms on Windows (15.6 ms timer granularity),
 * which made the booth laptop run at 16 Hz instead of 20.
 */
const CLOCK_POLLS_PER_TICK = 5;

export interface BindOptions {
  data: GameData;
  joinUrl: () => string;
  rng?: () => number;
  scorer?: Scorer;
}

export interface BoundGame {
  game: Game;
  stop(): void;
}

/**
 * Glue between sockets and the game: validates every phone message, maps sockets to members,
 * and runs the 20 Hz clock. All rules live in `Game` / `World`.
 */
export function bindGame(hub: Hub, options: BindOptions): BoundGame {
  const memberOf = new Map<Client, string>();
  const clientOf = new Map<string, Client>();

  const game = new Game({
    ...options,
    out: {
      toPhone(memberId, event, data) {
        const client = clientOf.get(memberId);
        if (client) hub.send(client, event, data);
      },
      toScreens(event, data) {
        hub.broadcast('screen', event, data);
      },
    },
  });

  function unbind(client: Client): void {
    const memberId = memberOf.get(client);
    if (!memberId) return;
    memberOf.delete(client);
    if (clientOf.get(memberId) === client) {
      clientOf.delete(memberId);
      game.leave(memberId, Date.now());
    }
  }

  function onJoin(client: Client, payload: PhoneToServer['join']): void {
    unbind(client); // the same socket joining again as someone else
    game.join(payload, Date.now(), (memberId) => {
      const previous = clientOf.get(memberId);
      if (previous && previous !== client) {
        // The same player opened the page twice: the newest tab wins.
        memberOf.delete(previous);
        previous.ws.close(4000, 'joined from another connection');
      }
      memberOf.set(client, memberId);
      clientOf.set(memberId, client);
    });
  }

  for (const event of Object.keys(phoneSchemas)) {
    if (!isPhoneEvent(event)) continue;
    hub.on('phone', event, (client, raw) => {
      const data = parsePhone(event, raw);
      if (data === null) return;
      if (event === 'join') {
        onJoin(client, data as PhoneToServer['join']);
        return;
      }
      const memberId = memberOf.get(client);
      if (memberId) game.onPhone<PhoneEvent>(memberId, event, data, Date.now());
    });
  }

  // The operator's keys on the big screen (Esc menu): start the vote, pause / resume the round.
  hub.on('screen', Ev.start, () => void game.start(Date.now()));
  hub.on('screen', Ev.toLobby, () => game.toLobby(Date.now()));
  let pausedBy: Client | null = null;
  hub.on('screen', Ev.pause, (client, raw) => {
    const paused = typeof raw === 'object' && raw !== null ? (raw as { paused?: unknown }).paused : undefined;
    if (typeof paused !== 'boolean') return;
    game.setPaused(paused, Date.now());
    pausedBy = game.paused ? client : null;
  });

  hub.onConnect((client) => {
    if (client.role !== 'screen') return;
    for (const [event, data] of game.screenState()) hub.send(client, event, data);
  });
  hub.onDisconnect((client) => {
    unbind(client);
    // The screen that paused is gone (closed, crashed): nobody could resume, so the round goes on.
    if (client === pausedBy) {
      pausedBy = null;
      game.setPaused(false, Date.now());
    }
  });

  const timer = setInterval(() => {
    try {
      game.tick(Date.now());
    } catch (error) {
      // A bug in one tick must not kill the booth: log it and keep ticking.
      console.error('[game] tick failed', error);
    }
  }, TICK_MS / CLOCK_POLLS_PER_TICK);

  return { game, stop: () => clearInterval(timer) };
}
