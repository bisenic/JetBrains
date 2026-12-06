import { z } from 'zod';
import {
  ATTACK_KINDS,
  CHARACTER_IDS,
  ITEM_IDS,
  MODE_IDS,
  PICKUP_IDS,
  SHAPE_IDS,
  type CharacterId,
  type ItemId,
  type ModeId,
  type PickupId,
  type ShapeId,
} from '../protocol';

/**
 * Schemas for `data/*.json`. Every object is strict: a misspelled key fails instead of being
 * silently ignored, because all game balance lives in these files.
 */

const text = z.string().min(1);
const hexColor = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'expected a colour like #7f52ff');
const ms = z.number().int().nonnegative();
const count = z.number().int().positive();
const metres = z.number().nonnegative();
/** Free-form numeric knobs, read by the effect / mode / pickup that owns them. */
const params = z.record(z.string(), z.number());

// --- characters.json --------------------------------------------------------

export const characterSchema = z.strictObject({
  id: z.enum(CHARACTER_IDS),
  name: text,
  language: text,
  ide: text,
  role: text,
  /** Two words under the name on the pick screen, e.g. "Iron Tank". */
  tagline: text,
  /** Character theme colour (the player colour is assigned separately per match). */
  color: hexColor,
  hp: count,
  /** Multiplier of `event.arena.moveSpeedMps`. */
  speed: z.number().positive(),
  /** Max loaded attacks in the FIFO queue (clips for BURST). */
  maxLoaded: count,
  base: z.enum(SHAPE_IDS),
  boost: z.enum(SHAPE_IDS),
});
export type Character = z.infer<typeof characterSchema>;

// --- attacks.json -----------------------------------------------------------

export const ATTACK_SLOTS = ['base', 'boost'] as const;
export type AttackSlot = (typeof ATTACK_SLOTS)[number];

/**
 * Where an attack reaches: the single source for the server's hit checks, the aim indicator on the big screen
 * and the bots. Distances are metres from the shooter's centre.
 * - `projectile`: flies `rangeM` at `speedMps`; its body is a circle of `radiusM`. `pellets` > 1 = a fan
 *   `spreadDeg` wide. `returnSpeedMps` = it flies back to its owner from max range (boomerang).
 *   `homing` = it turns toward the nearest enemy within `seekRangeM`, at most `turnRateDeg` per second. With
 *   `fovDeg` it only sees enemies inside that cone around its own heading. It never sees through obstacles.
 *   `turnMinSpeedPct` (boomerang): flies out fast and brakes toward max range, `speed * sqrt(1 - travelled/range)`,
 *   never below this share; on the way back it speeds up the same way to `returnSpeedMps`.
 *   `lifeMs` = it is gone this long after it was fired, however far it got. `bounces` = after a hit it does not
 *   end but jumps on to the nearest enemy it has not hit yet (within `bounceRangeM`, else `homing.seekRangeM`,
 *   else `rangeM`, and in sight), at most this many times. Each jump may fly that same reach (not a fresh full
 *   `rangeM`), so a snake that misses its next target fizzles out close by. No such enemy = it ends as usual.
 * - `cone`: instant, hits everything within `rangeM` inside `coneDeg` (Gopher's short slash).
 * - `beam`: a laser held for `ticks` x `tickMs` from the shooter's centre along the aim direction, `rangeM` long
 *   (or up to the first obstacle) and `widthM` wide. Every tick (the first one at once) hits every enemy whose
 *   body touches it. The beam follows the shooter and the shooter cannot fire anything else while it is on.
 *   Held FIRE (see World.autoFire): it starts as soon as the player drags or holds, turns with the drag
 *   (`turnRateDeg`), and the next charge takes over when one ends, for as long as FIRE is held.
 * - `spin`: a tornado around the shooter, `radiusM` around its centre, for `ticks` x `tickMs`. Every tick (the
 *   first one at once) hits every enemy whose body touches it. It moves with the shooter, who cannot fire anything
 *   else while it spins. Held FIRE chains the charges one after another, like the laser.
 * - `spot`: placed `rangeM` in front. A trap triggers within `radiusM`; a summoned creature (Py's snake) appears
 *   there with a body of `radiusM`.
 * - `wall`: placed `rangeM` in front, `lengthM` across the aim direction, `thicknessM` thick.
 * - `self`: no reach (heal, reflect).
 */
export const attackGeometrySchema = z.discriminatedUnion('type', [
  z
    .strictObject({
      type: z.literal('projectile'),
      rangeM: z.number().positive(),
      radiusM: z.number().positive(),
      speedMps: z.number().positive(),
      pellets: count.optional(),
      spreadDeg: z.number().positive().max(360).optional(),
      returnSpeedMps: z.number().positive().optional(),
      turnMinSpeedPct: z.number().gt(0).max(1).optional(),
      lifeMs: ms.positive().optional(),
      bounces: count.optional(),
      /** With `bounces`: how far a jump reaches, and how far the snake may fly on each jump. */
      bounceRangeM: z.number().positive().optional(),
      homing: z
        .strictObject({
          seekRangeM: z.number().positive(),
          turnRateDeg: z.number().positive(),
          fovDeg: z.number().positive().max(360).optional(),
        })
        .optional(),
    })
    .refine((g) => ((g.pellets ?? 1) > 1) === (g.spreadDeg !== undefined), 'pellets > 1 and spreadDeg go together'),
  z.strictObject({ type: z.literal('cone'), rangeM: z.number().positive(), coneDeg: z.number().positive().max(360) }),
  z.strictObject({
    type: z.literal('beam'),
    rangeM: z.number().positive(),
    widthM: z.number().positive(),
    ticks: count,
    tickMs: ms,
    /** While FIRE is held and dragged, the laser turns toward the aim at most this fast (deg/s). */
    turnRateDeg: z.number().positive().optional(),
  }),
  z.strictObject({ type: z.literal('spin'), radiusM: z.number().positive(), ticks: count, tickMs: ms }),
  z.strictObject({ type: z.literal('spot'), rangeM: metres, radiusM: z.number().positive() }),
  z.strictObject({
    type: z.literal('wall'),
    rangeM: metres,
    lengthM: z.number().positive(),
    thicknessM: z.number().positive(),
  }),
  z.strictObject({ type: z.literal('self') }),
]);
export type AttackGeometry = z.infer<typeof attackGeometrySchema>;
export type ProjectileGeometry = Extract<AttackGeometry, { type: 'projectile' }>;
/** Attacks that stay on the field for a while and hit on every tick (laser, tornado). */
export type ChannelGeometry = Extract<AttackGeometry, { type: 'beam' | 'spin' }>;

export const attackSchema = z.strictObject({
  shape: z.enum(SHAPE_IDS),
  name: text,
  /** What the player draws, as shown in hints and tips, e.g. "λ". */
  symbol: text,
  character: z.enum(CHARACTER_IDS),
  slot: z.enum(ATTACK_SLOTS),
  strokes: z.number().int().min(1).max(3),
  /** Complexity tier, GAME_DESIGN §4. */
  tier: z.union([z.literal(1), z.literal(2), z.literal(3)]),
  kind: z.enum(ATTACK_KINDS),
  /** STACK: max stack (one drawing = one charge). BURST: shots in one clip (one drawing = a full clip). */
  charges: count,
  /** Minimum ms between two shots of this attack. BURST: the hold / aimed-clip fire rate. */
  intervalMs: ms,
  /** Damage per hit before accuracy: lerp(min, max) by the drawing score. */
  dmg: z
    .strictObject({ min: z.number().nonnegative(), max: z.number().nonnegative() })
    .refine((dmg) => dmg.min <= dmg.max, 'dmg.min must be <= dmg.max'),
  /** The one description of where this attack reaches. The server simulation and every visual read it. */
  geometry: attackGeometrySchema,
  /** Registered in `apps/server/src/effects/` by id. */
  effect: z.strictObject({ id: text, params }),
});
export type Attack = z.infer<typeof attackSchema>;

// --- pickups.json -----------------------------------------------------------

export const pickupSchema = z.strictObject({
  id: z.enum(PICKUP_IDS),
  name: text,
  /** Relative spawn chance. */
  weight: z.number().positive(),
  /** How long the effect lasts. 0 = instant or counted in uses (see params). */
  durationMs: ms,
  params,
});
export type Pickup = z.infer<typeof pickupSchema>;

export const pickupsFileSchema = z.strictObject({
  spawnIntervalMs: ms,
  maxOnField: count,
  /** Pick-up distance in metres. */
  radiusM: z.number().positive(),
  /** Unclaimed pickups disappear after this long. */
  lifetimeMs: ms,
  items: z.array(pickupSchema),
});
export type PickupsFile = z.infer<typeof pickupsFileSchema>;

// --- items.json -------------------------------------------------------------

/** A stackable item a bug drops. What its `params` mean is in `apps/server/src/game/items.ts`. */
export const itemSchema = z.strictObject({
  id: z.enum(ITEM_IDS),
  name: text,
  /** One emoji, shown on the phone. */
  icon: text,
  /** One line: what one copy does. */
  description: text,
  /** Relative drop chance. */
  weight: z.number().positive(),
  params,
});
export type Item = z.infer<typeof itemSchema>;

export const itemsFileSchema = z.strictObject({
  drops: z
    .strictObject({
      /** A player gets an item every `killsMin`..`killsMax` bug kills (a new random number after each item). */
      killsMin: count,
      killsMax: count,
      /**
       * How much the kills needed grow with the spawn rate: needed = kills * (1 + (spawnScale - 1) * this),
       * where spawnScale = bugs in the current wave / bugs in the first wave. 0 = never grows, 1 = grows as
       * fast as the waves do (the same items per minute all round).
       */
      spawnScaling: z.number().min(0).max(1),
      /** A dropped item lies where the bug died this long, then flies to the player who earned it. */
      magnetDelayMs: ms,
      magnetSpeedMps: z.number().positive(),
      /** Pick-up distance of a healing orb, metres (plus the player's body). */
      orbRadiusM: z.number().positive(),
      /** An orb nobody took disappears after this long. */
      orbLifetimeMs: ms,
    })
    .refine((drops) => drops.killsMin <= drops.killsMax, 'killsMin must be <= killsMax'),
  items: z.array(itemSchema),
});
export type ItemsFile = z.infer<typeof itemsFileSchema>;

// --- modes.json -------------------------------------------------------------

export const modeSchema = z
  .strictObject({
    id: z.enum(MODE_IDS),
    name: text,
    /** One line for the vote screen. */
    description: text,
    minPlayers: count,
    maxPlayers: count,
    lateJoin: z.boolean(),
    /** 0 = free for all, 1 = everyone on one team (co-op), 2 = two teams. */
    teams: z.number().int().min(0).max(2),
    params,
  })
  .refine((mode) => mode.minPlayers <= mode.maxPlayers, 'minPlayers must be <= maxPlayers');
export type Mode = z.infer<typeof modeSchema>;

// --- event.json -------------------------------------------------------------

export const DIFFICULTIES = ['kids', 'normal', 'hard'] as const;
export type Difficulty = (typeof DIFFICULTIES)[number];

const difficultySchema = z
  .strictObject({
    /** Scores below this fizzle (`Syntax error!`). */
    fizzleBelow: z.number().min(0).max(100),
    /** Scores at or above this are perfect (`0 warnings!`). */
    perfectAt: z.number().min(0).max(100),
  })
  .refine((d) => d.fizzleBelow < d.perfectAt, 'fizzleBelow must be < perfectAt');
export type DifficultyConfig = z.infer<typeof difficultySchema>;

/**
 * A round blob at (x, z), or, with `toX`/`toZ`, a rounded bar from (x, z) to (toX, toZ). Either way the shape
 * is everything within `radiusM` of that point or line, so walls can run at any angle and have no corners.
 */
const arenaShape = z.strictObject({
  x: z.number(),
  z: z.number(),
  radiusM: z.number().positive(),
  toX: z.number().optional(),
  toZ: z.number().optional(),
});
export type ArenaShape = z.infer<typeof arenaShape>;

export const eventSchema = z.strictObject({
  eventName: text,
  adminPin: z.string().regex(/^\d{4,8}$/, 'expected 4-8 digits'),
  difficulty: z.enum(DIFFICULTIES),
  roundSeconds: z.number().int().min(20).max(120),
  /** Players in one match. Characters are unique per match, so this cannot exceed the roster. */
  maxPlayers: z.number().int().min(1).max(CHARACTER_IDS.length),
  enabledModes: z.array(z.enum(MODE_IDS)).min(1),
  enabledCharacters: z.array(z.enum(CHARACTER_IDS)).min(1),
  prizes: z.array(z.strictObject({ minScore: z.number().nonnegative(), label: text })),
  timings: z.strictObject({
    resultsMs: ms,
    tipMs: ms,
    voteMs: ms,
    /** Lobby: once everybody here is ready, the round starts this long after (the operator can start it sooner). */
    lobbyCountdownMs: ms,
    pickMs: ms,
    respawnMs: ms,
    spawnShieldMs: ms,
  }),
  scoring: z.strictObject({
    /** Extra damage for a perfect drawing, 0.1 = +10%. */
    perfectBonus: z.number().min(0),
    /** Score cap when the drawing is closer to another shape of the same character. */
    otherShapeCap: z.number().min(0).max(100),
    /** Score curve: score = 100 * (raw / 100) ^ ease. Below 1 is more generous (0.7: raw 60 -> 70), 1 = raw. */
    ease: z.number().gt(0).max(1),
    difficulties: z.strictObject({ kids: difficultySchema, normal: difficultySchema, hard: difficultySchema }),
  }),
  drawing: z.strictObject({
    /** Reject drawings whose bounding box is smaller than this share of the canvas side. */
    minBoxPct: z.number().min(0).max(1),
    maxStrokes: z.number().int().min(1).max(3),
    pointsPerStroke: z.number().int().min(8).max(64),
    /** The phone submits this long after the last stroke, once the target shape's stroke count is reached. */
    autoSubmitMs: ms,
    /** While the drawing still has fewer strokes than the target shape: wait this long for the next stroke. */
    nextStrokeWaitMs: ms,
    /**
     * Shots one drawing gives, times the attack's `charges`: STACK gets this many charges per drawing (and holds
     * up to `charges` x this), BURST gets a clip of `charges` x this. 1 = the attacks.json numbers as they are.
     */
    ammoMultiplier: z.number().int().min(1).max(10),
  }),
  fire: z.strictObject({
    /** Finger down longer than this without dragging = hold (BURST auto-fire). */
    holdMs: ms,
    /** Phone: a press shorter than this that barely moved is a tap, even if the thumb slid past the dead zone. */
    tapMs: ms,
    /** Phone: drag farther than this from where the thumb landed = aiming. The larger of the two is used: */
    aimDeadZonePx: z.number().nonnegative(),
    /** ...this one is a share of the screen's shorter side, so the dead zone grows with the screen. */
    aimDeadZonePct: z.number().min(0).max(0.5),
    /** No `aim` for this long = the aiming state ends. */
    aimTimeoutMs: ms,
    /** A shot asked for while the attack is still cooling down (`intervalMs`) fires as soon as it can, if that is within this long. */
    bufferMs: ms,
    /** Tap auto-aim: nearest enemy inside this cone around the facing direction. */
    autoAimConeDeg: z.number().positive().max(360),
  }),
  /** The big-screen aim indicator. Keep it subtle: everyone sees everyone's. */
  aim: z.strictObject({
    /** Opacity of the band that shows where the shot's body flies (real range, real hit width). */
    opacity: z.number().min(0).max(1),
    fadeMs: ms,
    /** Thin centre line: dashes and gaps along the real range. */
    dashM: z.number().positive(),
    gapM: z.number().nonnegative(),
    centreWidthM: z.number().positive(),
    centreOpacity: z.number().min(0).max(1),
    /** The two edge ticks of a cone or fan: as long as the real range, at the real angle. */
    coneTickOpacity: z.number().min(0).max(1),
    /** A thin outline around the band (both sides and the round cap), drawn over the grass. */
    edgeWidthM: z.number().positive(),
    edgeOpacity: z.number().min(0).max(1),
  }),
  arena: z.strictObject({
    name: text,
    /** The arena is a rectangle centred on the origin: x in +-halfWidthM, z in +-halfDepthM. */
    halfWidthM: z.number().positive(),
    halfDepthM: z.number().positive(),
    /** Speed of a character with `speed: 1.0`. */
    moveSpeedMps: z.number().positive(),
    playerRadiusM: z.number().positive(),
    /**
     * Solid: block movement and projectiles. `kind` only tells the screen what to draw. A `cliff` is drawn by
     * nothing: it is the solid part of a big model listed in `scenery` (one model may need several shapes).
     */
    obstacles: z.array(arenaShape.extend({ kind: z.enum(['rock', 'hill', 'wall', 'tree', 'cliff']) })),
    /** Blocks movement only: shots fly over it. */
    water: z.array(arenaShape),
    /**
     * Models the screen draws at a fixed spot (the server ignores them): `model` is a file under
     * assets/models/terrain without ".glb" ("maze/maze_L_01"), turned `yawDeg` around the up axis.
     * Written by scripts/make-arena.ts together with their `cliff` obstacles.
     */
    scenery: z
      .array(z.strictObject({ model: text, x: z.number(), z: z.number(), yawDeg: z.number().optional() }))
      .optional(),
  }),
});
export type EventConfig = z.infer<typeof eventSchema>;

// --- tips.json --------------------------------------------------------------

const tipBody = {
  /** Shown on the tip card and on pickup: one sentence, no shortcut inside. */
  text,
  /** Shortcut on Windows / Linux, default keymap. */
  win: text,
  /** Shortcut on macOS, default keymap. */
  mac: text,
  /** A human checked the shortcut in the real IDE. */
  verified: z.boolean(),
};

export const tipSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('character'), ref: z.enum(CHARACTER_IDS), ...tipBody }),
  z.strictObject({ kind: z.literal('pickup'), ref: z.enum(PICKUP_IDS), ...tipBody }),
]);
export type Tip = z.infer<typeof tipSchema>;

// --- everything -------------------------------------------------------------

export interface GameData {
  characters: Record<CharacterId, Character>;
  attacks: Record<ShapeId, Attack>;
  pickups: Omit<PickupsFile, 'items'> & { items: Record<PickupId, Pickup> };
  items: Omit<ItemsFile, 'items'> & { items: Record<ItemId, Item> };
  modes: Record<ModeId, Mode>;
  event: EventConfig;
  tips: Tip[];
}

/** The data files, parsed from JSON but not validated yet. */
export interface RawGameData {
  characters: unknown;
  attacks: unknown;
  pickups: unknown;
  items: unknown;
  modes: unknown;
  event: unknown;
  tips: unknown;
}

export const DATA_FILES = {
  characters: 'characters.json',
  attacks: 'attacks.json',
  pickups: 'pickups.json',
  items: 'items.json',
  modes: 'modes.json',
  event: 'event.json',
  tips: 'tips.json',
} as const satisfies Record<keyof RawGameData, string>;
