// `@sb/shared/validate`: runtime checks for messages a phone sends. The server must never
// trust a payload: anyone at the booth can open the page and send whatever they like.
import { z } from 'zod';
import { isValidGlyph } from './glyph';
import { CHARACTER_IDS, MODE_IDS, type Glyph, type PhoneToServer } from './protocol';

export const MAX_NAME_LENGTH = 16;

const glyph = z.custom<Glyph>((value) => isValidGlyph(value), 'invalid glyph');
const axis = z.number().transform((value) => Math.max(-1, Math.min(1, value)));
/** Accepts `{}`, nothing at all, or junk: the event name is the whole message. */
const empty = z.unknown().transform((): Record<never, never> => ({}));

export const phoneSchemas = {
  join: z.object({
    name: z
      .string()
      .max(200)
      .transform((name) => name.trim().slice(0, MAX_NAME_LENGTH)),
    token: z.string().max(64).optional(),
  }),
  pickCharacter: z.object({ id: z.enum(CHARACTER_IDS) }),
  ready: z.object({ ready: z.boolean() }),
  playAgain: empty,
  toLobby: empty,
  vote: z.object({ mode: z.enum(MODE_IDS) }),
  input: z.object({ x: axis, y: axis }),
  draw: z.object({ glyph, localScore: z.number() }),
  fireDown: empty,
  aim: z.object({ angle: z.number() }),
  fireUp: z.object({ angle: z.number().optional() }).or(empty),
  practiceDraw: z.object({ glyph }),
} satisfies { [K in keyof PhoneToServer]: z.ZodType<PhoneToServer[K]> };

export type PhoneEvent = keyof PhoneToServer;

export function isPhoneEvent(event: string): event is PhoneEvent {
  return Object.hasOwn(phoneSchemas, event);
}

/** The typed payload, or null when it does not match PROTOCOL.md. Never throws. */
export function parsePhone<K extends PhoneEvent>(event: K, data: unknown): PhoneToServer[K] | null {
  // `satisfies` above proves each schema matches its event; TS cannot follow that through a generic index.
  const schema = phoneSchemas[event] as unknown as z.ZodType<PhoneToServer[K]>;
  const result = schema.safeParse(data);
  return result.success ? result.data : null;
}
