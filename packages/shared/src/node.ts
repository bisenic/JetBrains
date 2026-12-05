// `@sb/shared/node`: file loaders. Node only (server, scripts, tests), never import from a browser app.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DataError, parseGameData } from './data/parse';
import { DATA_FILES, type GameData, type RawGameData } from './data/schema';
import { parseTemplates, templateFileName } from './data/templates';
import { SHAPE_IDS, type ShapeId } from './protocol';
import type { TemplateSet } from './recognizer';

function readJson(dir: string, file: string, problems: string[]): unknown {
  const path = join(dir, file);
  let content: string;
  try {
    content = readFileSync(path, 'utf8');
  } catch {
    problems.push(`${file}: cannot read ${path}`);
    return undefined;
  }
  try {
    return JSON.parse(content.replace(/^﻿/, '')) as unknown;
  } catch (error) {
    problems.push(`${file}: not valid JSON (${error instanceof Error ? error.message : String(error)})`);
    return undefined;
  }
}

/**
 * Load and validate `data/*.json` from `dir`. Throws a `DataError` that lists every problem
 * (unreadable file, broken JSON, wrong field, broken link between files).
 */
export function loadGameData(dir: string): GameData {
  const problems: string[] = [];
  const raw = {} as RawGameData;
  for (const key of Object.keys(DATA_FILES) as (keyof RawGameData)[]) {
    raw[key] = readJson(dir, DATA_FILES[key], problems);
  }
  if (problems.length > 0) throw new DataError(problems);
  return parseGameData(raw);
}

/**
 * Load and validate the shape templates `<dir>/templates/<shape>.json` (`dir` is the data dir). A shape
 * without a file has no templates (it always fizzles); a broken file throws a `DataError`.
 */
export function loadTemplates(dir: string): TemplateSet {
  const problems: string[] = [];
  const raw: Partial<Record<ShapeId, unknown>> = {};
  for (const shape of SHAPE_IDS) {
    const file = templateFileName(shape);
    if (existsSync(join(dir, file))) raw[shape] = readJson(dir, file, problems);
  }
  if (problems.length > 0) throw new DataError(problems);
  return parseTemplates(raw);
}
