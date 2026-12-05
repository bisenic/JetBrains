import type { Glyph, ShapeId } from '../protocol';

/**
 * `data/templates/<shape>.json` text: one sample per line, so a diff shows which samples changed.
 * Used by the /calibrate save endpoint and the starter-template script.
 */
export function formatTemplateFile(file: { shape: ShapeId; samples: readonly Glyph[] }): string {
  const samples = file.samples.map((sample) => `    ${JSON.stringify(sample)}`).join(',\n');
  return `{\n  "shape": ${JSON.stringify(file.shape)},\n  "samples": [\n${samples}\n  ]\n}\n`;
}
