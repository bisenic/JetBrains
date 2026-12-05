import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { SHAPE_IDS, aimShapeOf } from '@sb/shared';
import { loadGameData } from '@sb/shared/node';

/**
 * The Godot aim indicator against the shared attack geometry: runs the real `AimIndicator` headless
 * (apps/screen/tests/aim_dump.gd), measures the meshes it built and compares them with `aimShapeOf`, which
 * apps/server/src/game/aimGeometry.test.ts in turn checks against the simulation's real hits.
 * Needs Godot 4: `GODOT_BIN`, or `godot` on the PATH. Skipped (with a note) when there is none.
 */
const root = fileURLToPath(new URL('..', import.meta.url));
const godot = process.env.GODOT_BIN ?? 'godot';

interface Drawn {
  visible: boolean;
  band_end?: number;
  band_width?: number;
  centre_end?: number;
  tick_end?: number;
  tick_angle?: number;
}

function dump(): Record<string, Drawn> | undefined {
  const run = spawnSync(`"${godot}" --headless --path apps/screen res://tests/aim_dump.tscn`, {
    cwd: root,
    shell: true,
    encoding: 'utf8',
    timeout: 60_000,
  });
  const line = (run.stdout ?? '').split(/\r?\n/).find((l) => l.startsWith('AIM_DUMP:'));
  return line ? (JSON.parse(line.slice('AIM_DUMP:'.length)) as Record<string, Drawn>) : undefined;
}

const drawn = dump();

describe.skipIf(!drawn)('Godot aim indicator = shared attack geometry', () => {
  const data = loadGameData(fileURLToPath(new URL('../data', import.meta.url)));

  for (const shape of SHAPE_IDS) {
    it(shape, () => {
      const aim = aimShapeOf(data.attacks[shape]);
      const got = drawn?.[shape];
      expect(got).toBeDefined();
      if (!aim) {
        expect(got?.visible).toBe(false); // heal, reflect, trap, wall: nothing
        return;
      }
      expect(got?.visible).toBe(true);
      expect(got?.centre_end).toBeCloseTo(aim.lengthM, 4); // as long as the real range
      if (aim.widthM > 0) {
        expect(got?.band_width).toBeCloseTo(aim.widthM, 4); // as wide as the real hit width
        expect(got?.band_end).toBeCloseTo(aim.lengthM + aim.widthM / 2, 4); // the shot's body at max range
      } else {
        expect(got?.band_width).toBeCloseTo(0, 4);
      }
      if (aim.coneHalfRad > 0) {
        expect(got?.tick_angle).toBeCloseTo(aim.coneHalfRad, 4); // ticks at the real cone angle
        expect(got?.tick_end).toBeCloseTo(aim.lengthM, 4);
      } else {
        expect(got?.tick_end ?? 0).toBeCloseTo(0, 4); // a straight shot has no ticks
      }
    });
  }
});

if (!drawn) console.warn('[screen-aim] Godot not found (set GODOT_BIN): the Godot indicator check was skipped.');
