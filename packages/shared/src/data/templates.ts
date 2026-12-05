import { z } from 'zod';
import { isValidGlyph } from '../glyph';
import { SHAPE_IDS, type Glyph, type ShapeId } from '../protocol';
import type { TemplateSet } from '../recognizer';
import { DataError } from './parse';

// --- data/templates/<shape>.json (recorded with /calibrate, T2) -------------

export const glyphSchema = z.custom<Glyph>((value) => isValidGlyph(value), {
  message: 'expected a glyph { strokes: [[x0, y0, x1, y1, ...]] }: 1-3 strokes of 0..255 integers',
});

export const templateFileSchema = z.strictObject({
  shape: z.enum(SHAPE_IDS),
  samples: z.array(glyphSchema),
});
export type TemplateFile = z.infer<typeof templateFileSchema>;

/** `data/templates/<shape>.json`. */
export const templateFileName = (shape: ShapeId): string => `templates/${shape}.json`;

/**
 * Validate the template files that exist (a shape without a file simply has no templates yet).
 * `raw` maps each shape to its parsed-but-unchecked JSON. Throws a `DataError` listing every problem.
 */
export function parseTemplates(raw: Partial<Record<ShapeId, unknown>>): TemplateSet {
  const problems: string[] = [];
  const out: TemplateSet = {};
  for (const shape of SHAPE_IDS) {
    if (!(shape in raw)) continue;
    const file = templateFileName(shape);
    const result = templateFileSchema.safeParse(raw[shape]);
    if (!result.success) {
      for (const issue of result.error.issues) {
        problems.push(`${file}: ${issue.path.length > 0 ? issue.path.join('.') : '(root)'}: ${issue.message}`);
      }
      continue;
    }
    if (result.data.shape !== shape) {
      problems.push(`${file}: "shape" is "${result.data.shape}", expected "${shape}"`);
      continue;
    }
    out[shape] = result.data.samples;
  }
  if (problems.length > 0) throw new DataError(problems);
  return out;
}
