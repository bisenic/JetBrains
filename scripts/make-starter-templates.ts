// Writes synthetic starter templates to data/templates/<shape>.json (T2). Run: `pnpm exec tsx scripts/make-starter-templates.ts`.
// Real samples recorded with /calibrate are better: this only fills shapes that have no file yet,
// unless you pass --force.
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SHAPE_IDS } from '../packages/shared/src/protocol';
import { syntheticTemplates } from '../packages/shared/src/recognizer/synthetic';
import { formatTemplateFile } from '../packages/shared/src/recognizer/format';

const SEED = 1;
/** Enough for every drawing variant (see SYNTHETIC_VARIANTS) to appear about three times. */
const SAMPLES = 15;

const dir = fileURLToPath(new URL('../data/templates', import.meta.url));
const force = process.argv.includes('--force');
mkdirSync(dir, { recursive: true });
const templates = syntheticTemplates(SEED, SAMPLES);
for (const shape of SHAPE_IDS) {
  const path = join(dir, `${shape}.json`);
  if (existsSync(path) && !force) {
    console.log(`skip  ${shape} (exists)`);
    continue;
  }
  writeFileSync(path, formatTemplateFile({ shape, samples: templates[shape] }));
  console.log(`wrote ${shape}`);
}
