import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import express, { type Express } from 'express';
import { formatTemplateFile, isValidGlyph, SHAPE_IDS, type GameData, type Glyph, type ShapeId } from '@sb/shared';
import { templateFileName } from '@sb/shared/data';
import { loadTemplates } from '@sb/shared/node';
import { dataDir } from './data';

/**
 * Dev-only API behind the /calibrate page (T2): read every template and record new samples into
 * `data/templates/<shape>.json`. Never mount it on the booth build: anyone on the Wi-Fi could write files.
 *
 *   GET    /api/calibrate               -> CalibrateInfo
 *   POST   /api/calibrate/:shape        { glyph } -> { shape, samples }   append one sample
 *   DELETE /api/calibrate/:shape/last   -> { shape, samples }             undo the last sample
 */

export interface CalibrateInfo {
  templates: Partial<Record<ShapeId, Glyph[]>>;
  shapes: { shape: ShapeId; symbol: string; name: string; character: string; strokes: number }[];
  characters: { id: string; name: string; color: string; shapes: ShapeId[] }[];
  scoring: GameData['event']['scoring'];
  difficulty: GameData['event']['difficulty'];
  drawing: GameData['event']['drawing'];
}

const isShape = (value: unknown): value is ShapeId => (SHAPE_IDS as readonly unknown[]).includes(value);

export function registerCalibrate(web: Express, data: GameData, dir: string = dataDir()): void {
  const save = (shape: ShapeId, samples: Glyph[]): void => {
    const path = join(dir, templateFileName(shape));
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, formatTemplateFile({ shape, samples }));
  };

  web.get('/api/calibrate', (_req, res) => {
    const info: CalibrateInfo = {
      templates: loadTemplates(dir),
      shapes: SHAPE_IDS.map((shape) => {
        const attack = data.attacks[shape];
        return {
          shape,
          symbol: attack.symbol,
          name: attack.name,
          character: attack.character,
          strokes: attack.strokes,
        };
      }),
      characters: Object.values(data.characters).map((c) => ({
        id: c.id,
        name: c.name,
        color: c.color,
        shapes: [c.base, c.boost],
      })),
      scoring: data.event.scoring,
      difficulty: data.event.difficulty,
      drawing: data.event.drawing,
    };
    res.set('Cache-Control', 'no-store').json(info);
  });

  web.post('/api/calibrate/:shape', express.json({ limit: '64kb' }), (req, res) => {
    const { shape } = req.params;
    const glyph: unknown = (req.body as { glyph?: unknown } | undefined)?.glyph;
    if (!isShape(shape)) {
      res.status(404).json({ error: `unknown shape "${shape}"` });
      return;
    }
    if (!isValidGlyph(glyph)) {
      res.status(400).json({ error: 'body must be { glyph } with a valid glyph' });
      return;
    }
    const samples = [...(loadTemplates(dir)[shape] ?? []), glyph];
    save(shape, samples);
    res.json({ shape, samples: samples.length });
  });

  web.delete('/api/calibrate/:shape/last', (req, res) => {
    const { shape } = req.params;
    if (!isShape(shape)) {
      res.status(404).json({ error: `unknown shape "${shape}"` });
      return;
    }
    const samples = (loadTemplates(dir)[shape] ?? []).slice(0, -1);
    save(shape, samples);
    res.json({ shape, samples: samples.length });
  });
}
