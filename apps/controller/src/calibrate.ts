import {
  checkDrawing,
  createRecognizer,
  decodeGlyph,
  encodeGlyph,
  type EventConfig,
  type Glyph,
  type Point,
  type Recognizer,
  type ShapeId,
  type Stroke,
  type TemplateSet,
} from '@sb/shared';

// /calibrate (dev only, T2): pick a shape, draw it, see the live score against the recorded templates,
// and save good drawings as new samples into data/templates/<shape>.json via the dev server.

/** What GET /api/calibrate returns (apps/server/src/calibrate.ts). */
interface CalibrateInfo {
  templates: TemplateSet;
  shapes: { shape: ShapeId; symbol: string; name: string; character: string; strokes: number }[];
  characters: { id: string; name: string; color: string; shapes: ShapeId[] }[];
  scoring: EventConfig['scoring'];
  difficulty: EventConfig['difficulty'];
  drawing: EventConfig['drawing'];
}

const API = '/api/calibrate';

function element<T extends HTMLElement>(id: string): T {
  const found = document.getElementById(id);
  if (!found) throw new Error(`#${id} is missing from calibrate.html`);
  return found as T;
}

const ui = {
  status: element('status'),
  shapes: element('shapes'),
  target: element('target'),
  score: element('score'),
  verdict: element('verdict'),
  ranking: element('ranking'),
  clear: element<HTMLButtonElement>('clear'),
  save: element<HTMLButtonElement>('save'),
  undo: element<HTMLButtonElement>('undo'),
  count: element('count'),
  samples: element('samples'),
  pad: element<HTMLCanvasElement>('pad'),
};
const ctx = ui.pad.getContext('2d');
if (!ctx) throw new Error('no 2d canvas');

let info: CalibrateInfo | undefined;
let recognizer: Recognizer = createRecognizer({});
let selected: ShapeId = 'lambda';
let strokes: Stroke[] = [];
let current: Stroke | null = null;
let pointerId: number | null = null;

const shapeInfo = (shape: ShapeId) => info?.shapes.find((s) => s.shape === shape);
const characterOf = (shape: ShapeId) => info?.characters.find((c) => c.shapes.includes(shape));

async function load(): Promise<void> {
  const res = await fetch(API, { cache: 'no-store' });
  if (!res.ok) throw new Error(`GET ${API}: ${res.status}`);
  info = (await res.json()) as CalibrateInfo;
  recognizer = createRecognizer(info.templates);
  const total = Object.values(info.templates).reduce((sum, list) => sum + (list?.length ?? 0), 0);
  ui.status.textContent = `${total} samples · difficulty ${info.difficulty}`;
  renderShapes();
  renderSelected();
  rescore();
}

function renderShapes(): void {
  if (!info) return;
  ui.shapes.replaceChildren(
    ...info.shapes.map(({ shape, symbol }) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.setAttribute('aria-pressed', String(shape === selected));
      button.style.color = characterOf(shape)?.color ?? '#fff';
      button.innerHTML = `${escapeHtml(symbol)}<small>${info?.templates[shape]?.length ?? 0}</small>`;
      button.addEventListener('click', () => {
        selected = shape;
        renderShapes();
        renderSelected();
        rescore();
      });
      return button;
    }),
  );
}

function renderSelected(): void {
  const meta = shapeInfo(selected);
  const character = characterOf(selected);
  ui.target.textContent = meta
    ? `${meta.symbol}  ${meta.name} · ${character?.name ?? meta.character} · ${meta.strokes} stroke${meta.strokes === 1 ? '' : 's'}`
    : selected;
  const samples = info?.templates[selected] ?? [];
  ui.count.textContent = `${samples.length} saved sample${samples.length === 1 ? '' : 's'} for ${selected}`;
  ui.undo.disabled = samples.length === 0;
  ui.samples.replaceChildren(...samples.map(thumbnail));
}

function thumbnail(glyph: Glyph): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  const size = 88;
  canvas.width = size;
  canvas.height = size;
  const c = canvas.getContext('2d');
  if (c) {
    c.strokeStyle = characterOf(selected)?.color ?? '#fff';
    c.lineWidth = 3;
    c.lineCap = 'round';
    c.lineJoin = 'round';
    for (const stroke of decodeGlyph(glyph)) drawStroke(c, stroke.map(({ x, y }) => ({ x: 8 + x * (size - 16), y: 8 + y * (size - 16) })));
  }
  return canvas;
}

function drawStroke(c: CanvasRenderingContext2D, stroke: readonly Point[]): void {
  const first = stroke[0];
  if (!first) return;
  c.beginPath();
  c.moveTo(first.x, first.y);
  if (stroke.length === 1) c.lineTo(first.x + 0.1, first.y);
  for (const { x, y } of stroke.slice(1)) c.lineTo(x, y);
  c.stroke();
}

// --- drawing pad -------------------------------------------------------------

function resizePad(): void {
  const ratio = window.devicePixelRatio || 1;
  const { width, height } = ui.pad.getBoundingClientRect();
  ui.pad.width = Math.round(width * ratio);
  ui.pad.height = Math.round(height * ratio);
  ctx?.setTransform(ratio, 0, 0, ratio, 0, 0);
  redraw();
}

function redraw(): void {
  if (!ctx) return;
  const { width, height } = ui.pad.getBoundingClientRect();
  ctx.clearRect(0, 0, width, height);
  // Faint hint of the target in the middle, like the game canvas.
  ctx.fillStyle = 'rgba(255,255,255,0.06)';
  ctx.font = `${Math.round(Math.min(width, height) * 0.5)}px system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(shapeInfo(selected)?.symbol ?? '', width / 2, height / 2);
  ctx.strokeStyle = characterOf(selected)?.color ?? '#fff';
  ctx.lineWidth = 6;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const stroke of strokes) drawStroke(ctx, stroke);
  if (current) drawStroke(ctx, current);
}

function localPoint(event: PointerEvent): Point {
  const rect = ui.pad.getBoundingClientRect();
  return { x: event.clientX - rect.left, y: event.clientY - rect.top };
}

ui.pad.addEventListener('pointerdown', (event) => {
  if (pointerId !== null) return;
  pointerId = event.pointerId;
  ui.pad.setPointerCapture(event.pointerId);
  current = [localPoint(event)];
  redraw();
});
ui.pad.addEventListener('pointermove', (event) => {
  if (event.pointerId !== pointerId || !current) return;
  const events = typeof event.getCoalescedEvents === 'function' ? event.getCoalescedEvents() : [event];
  for (const e of events.length > 0 ? events : [event]) current.push(localPoint(e));
  redraw();
});
const endStroke = (event: PointerEvent): void => {
  if (event.pointerId !== pointerId) return;
  pointerId = null;
  if (current && current.length > 0) strokes.push(current);
  current = null;
  redraw();
  rescore();
};
ui.pad.addEventListener('pointerup', endStroke);
ui.pad.addEventListener('pointercancel', endStroke);

// --- scoring -----------------------------------------------------------------

function currentGlyph(): Glyph {
  return encodeGlyph(strokes, info?.drawing.pointsPerStroke);
}

function rescore(): void {
  ui.ranking.replaceChildren();
  if (!info || strokes.length === 0) {
    ui.score.textContent = '–';
    ui.score.dataset.fizzle = 'false';
    ui.verdict.textContent = 'Draw the shape on the right.';
    ui.save.disabled = true;
    return;
  }
  const { width, height } = ui.pad.getBoundingClientRect();
  const rejection = checkDrawing(strokes, { width, height }, info.drawing);
  // A template must be a drawing the game itself would accept.
  ui.save.disabled = rejection !== null;
  if (rejection) {
    ui.score.textContent = '✕';
    ui.score.dataset.fizzle = 'true';
    ui.verdict.textContent = `Rejected: ${rejection.replace(/_/g, ' ')}`;
    return;
  }

  const options = {
    fizzleBelow: info.scoring.difficulties[info.difficulty].fizzleBelow,
    otherShapeCap: info.scoring.otherShapeCap,
    ease: info.scoring.ease,
  };
  const glyph = currentGlyph();
  const characterShapes = characterOf(selected)?.shapes ?? [selected];
  const result = recognizer.score(glyph, selected, characterShapes, options);
  ui.score.textContent = String(result.score);
  ui.score.dataset.fizzle = String(result.fizzle);
  const perfect = result.score >= info.scoring.difficulties[info.difficulty].perfectAt;
  ui.verdict.textContent = result.fizzle ? 'Syntax error! (fizzle)' : perfect ? '0 warnings! (perfect)' : 'OK';

  // How every shape would score this drawing on its own: shows which shapes are confusable.
  const ranked = info.shapes
    .map(({ shape, symbol }) => ({ symbol, shape, score: recognizer.score(glyph, shape, [shape], options).score }))
    .sort((a, b) => b.score - a.score)
    .slice(0, 4);
  ui.ranking.replaceChildren(
    ...ranked.map(({ symbol, shape, score }) => {
      const li = document.createElement('li');
      li.textContent = `${symbol}  ${shape}: ${score}`;
      if (shape === selected) li.style.fontWeight = '700';
      return li;
    }),
  );
}

function clear(): void {
  strokes = [];
  current = null;
  redraw();
  rescore();
}

ui.clear.addEventListener('click', clear);

ui.save.addEventListener('click', () => {
  const glyph = currentGlyph();
  ui.save.disabled = true;
  fetch(`${API}/${selected}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ glyph }),
  })
    .then(async (res) => {
      if (!res.ok) throw new Error(`save failed: ${res.status} ${await res.text()}`);
      strokes = [];
      await load();
      redraw();
    })
    .catch(showError);
});

ui.undo.addEventListener('click', () => {
  const count = info?.templates[selected]?.length ?? 0;
  if (count === 0 || !window.confirm(`Delete the last saved ${selected} sample?`)) return;
  fetch(`${API}/${selected}/last`, { method: 'DELETE' })
    .then(async (res) => {
      if (!res.ok) throw new Error(`delete failed: ${res.status}`);
      await load();
    })
    .catch(showError);
});

function showError(error: unknown): void {
  ui.status.textContent = error instanceof Error ? error.message : String(error);
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
}

window.addEventListener('resize', resizePad);
resizePad();
load().catch((error: unknown) => {
  showError(error);
  ui.status.textContent += ' (is the dev server running? /calibrate needs `pnpm dev`)';
});
