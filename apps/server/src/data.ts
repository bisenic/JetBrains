import { fileURLToPath } from 'node:url';
import type { GameData } from '@sb/shared';
import { loadGameData } from '@sb/shared/node';

/** `data/` at the repo root, or `SB_DATA_DIR`. */
export function dataDir(env: NodeJS.ProcessEnv = process.env): string {
  return env.SB_DATA_DIR ?? fileURLToPath(new URL('../../../data', import.meta.url));
}

/** Throws a `DataError` listing every problem in data/*.json. */
export function loadData(dir: string = dataDir()): GameData {
  return loadGameData(dir);
}
