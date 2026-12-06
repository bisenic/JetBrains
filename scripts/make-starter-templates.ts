// Writes synthetic starter templates to data/templates/<shape>.json (T2). Run: `pnpm exec tsx scripts/make-starter-templates.ts`.
// Real samples recorded with /calibrate are better: this only fills shapes that have no file yet,
// unless you pass --force.
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SHAPE_IDS } from '../packages/shared/src/protocol';
import { synthetics, syntheticTemplates } from '../packages/shared/src/recognizer/synthetic';
import { formatTemplateFile } from '../packages/shared/src/recognizer/format';

const SEED = 1;
/** At least this many per shape... */
const SAMPLES = 15;
/** ...and every drawing variant (see SYNTHETIC_VARIANTS) at least this often. */
const PER_VARIANT = 2;

const dir = fileURLToPath(new URL('../data/templates', import.meta.url));
const force = process.argv.includes('--force');
mkdirSync(dir, { recursive: true });
const most = Math.max(SAMPLES, ...SHAPE_IDS.map((shape) => synthetics(shape).length * PER_VARIANT));
// Each shape has its own random stream, so the first samples stay the same when `most` grows.
const templates = syntheticTemplates(SEED, most);
for (const shape of SHAPE_IDS) {
  const path = join(dir, `${shape}.json`);
  if (existsSync(path) && !force) {
    console.log(`skip  ${shape} (exists)`);
    continue;
  }
  writeFileSync(path, formatTemplateFile({ shape, samples: templates[shape].slice(0, Math.max(SAMPLES, synthetics(shape).length * PER_VARIANT)) }));
  console.log(`wrote ${shape}`);
}
