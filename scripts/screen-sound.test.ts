import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { SHAPE_IDS } from '@sb/shared';

/**
 * Big screen sounds: assets/sounds/sounds.json against the clips on disk (always), and the real Godot
 * `SoundLayer` run headless (apps/screen/tests/sound_dump.gd): every clip loads, loops loop, and a scripted match
 * (snapshots, fx, phases) plays exactly the expected events. The Godot part needs `GODOT_BIN` or `godot` on the
 * PATH and is skipped without it.
 */
const root = fileURLToPath(new URL('..', import.meta.url));
const soundsDir = `${root}assets/sounds`;
const godot = process.env.GODOT_BIN ?? 'godot';

interface EventCfg {
  clips: string[];
  db: number;
  pitch: [number, number];
  cooldownMs?: number;
  voices?: number;
}
interface Manifest {
  events: Record<string, EventCfg>;
  loops: Record<string, { clip: string; db: number; perDoublingDb: number; maxDb: number }>;
  shotLoops: Record<
    string,
    { clip: string; db: number; pitch: [number, number]; max: number; speedPitch?: [number, number]; turnEvent?: string }
  >;
  /** Clips on disk (make-sounds.py builds them) that the game does not play right now. */
  spareClips?: string[];
}
interface Dump {
  clips: Record<string, { length: number; loop: boolean }>;
  events: Record<string, string[]>;
  loops: string[];
  steps: Record<string, string[]>;
  loopTargetsAfterRun: Record<string, number>;
  shotLoops: string[];
}

const manifest = JSON.parse(readFileSync(`${soundsDir}/sounds.json`, 'utf8')) as Manifest;
const referenced = new Set([
  ...Object.values(manifest.events).flatMap((e) => e.clips),
  ...Object.values(manifest.loops).map((l) => l.clip),
  ...Object.values(manifest.shotLoops).map((l) => l.clip),
]);

describe('assets/sounds/sounds.json', () => {
  it('every clip it names exists', () => {
    for (const clip of referenced) expect(existsSync(`${soundsDir}/${clip}.ogg`), clip).toBe(true);
  });
  it('every .ogg is used (no dead files)', () => {
    for (const file of readdirSync(soundsDir).filter((f) => f.endsWith('.ogg'))) {
      const clip = file.slice(0, -4);
      expect(referenced.has(clip) || (manifest.spareClips ?? []).includes(clip), file).toBe(true);
    }
  });
  it('every attack has its own fire sound', () => {
    for (const shape of SHAPE_IDS) expect(manifest.events[`fire.${shape}`], shape).toBeDefined();
  });
  it('levels and pitches are sane', () => {
    for (const [name, e] of Object.entries(manifest.events)) {
      expect(e.clips.length, name).toBeGreaterThan(0);
      expect(e.db, name).toBeLessThanOrEqual(name.startsWith('fire') || name.startsWith('boomerang') ? 3 : 0);
      expect(e.pitch[0], name).toBeGreaterThan(0.25);
      expect(e.pitch[1], name).toBeGreaterThanOrEqual(e.pitch[0]);
    }
    for (const [name, l] of Object.entries(manifest.loops)) expect(l.maxDb, name).toBeGreaterThanOrEqual(l.db);
    for (const [shape, l] of Object.entries(manifest.shotLoops)) {
      expect(SHAPE_IDS as readonly string[], shape).toContain(shape);
      expect(l.db, shape).toBeLessThanOrEqual(0);
      expect(l.pitch[1], shape).toBeGreaterThanOrEqual(l.pitch[0]);
      expect(l.max, shape).toBeGreaterThan(0);
      if (l.turnEvent) expect(manifest.events[l.turnEvent], shape).toBeDefined();
      if (l.speedPitch) expect(l.speedPitch[1], shape).toBeGreaterThanOrEqual(l.speedPitch[0]);
    }
  });
});

function dump(): Dump | undefined {
  const run = spawnSync(`"${godot}" --headless --path apps/screen res://tests/sound_dump.tscn`, {
    cwd: root,
    shell: true,
    encoding: 'utf8',
    timeout: 60_000,
  });
  const line = (run.stdout ?? '').split(/\r?\n/).find((l) => l.startsWith('SOUND_DUMP:'));
  return line ? (JSON.parse(line.slice('SOUND_DUMP:'.length)) as Dump) : undefined;
}

const drawn = dump();

describe.skipIf(!drawn)('Godot SoundLayer', () => {
  const d = drawn as Dump;

  it('loads every clip, loops loop and one-shots do not', () => {
    const loopClips = new Set([
      ...Object.values(manifest.loops).map((l) => l.clip),
      ...Object.values(manifest.shotLoops).map((l) => l.clip),
    ]);
    for (const clip of referenced) {
      const got = d.clips[clip];
      expect(got, clip).toBeDefined();
      expect(got?.length, clip).toBeGreaterThan(0.05);
      expect(got?.loop, clip).toBe(loopClips.has(clip));
    }
    expect(d.loops.sort()).toEqual(Object.keys(manifest.loops).sort());
  });

  it('plays the right events for a scripted match', () => {
    expect(d.steps).toEqual({
      phase_playing: ['round_start'],
      first_snapshot: [],
      fire_run_respawn: ['fire.sigma', 'respawn', 'rocket', 'pickup_spawn'],
      loads: ['load.grip', 'load'],
      fire_lambda: ['fire.lambda'],
      death_is_not_a_shot: [],
      hit_twice: ['hit'], // the second one is inside the cooldown
      bomb: ['bomb'],
      hit_bug: ['hit.bug'],
      ko_player: ['ko'],
      ko_bug: ['squash'],
      others: ['perfect', 'fizzle', 'heal', 'reflect', 'stun', 'pickup'],
      shot_loop: [],
      boomerang_turn: ['boomerang.turn'],
      phase_results: ['round_end'],
      muted: [],
    });
  });

  it('turns the running footsteps up for a runner, at the manifest level', () => {
    expect(d.loopTargetsAfterRun.run).toBeCloseTo(10 ** ((manifest.loops.run?.db ?? Number.NaN) / 20), 4);
    expect(d.loopTargetsAfterRun.walk).toBe(0);
    expect(d.loopTargetsAfterRun.bugs).toBe(0);
  });

  it('a flying boomerang gets its own looping voice', () => {
    expect(d.shotLoops).toEqual(['s1']);
  });
});
