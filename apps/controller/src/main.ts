import {
  connect,
  checkDrawing,
  encodeGlyph,
  Ev,
  type CharacterId,
  type DrawingRejection,
  type ConnectionStatus,
  type MePayload,
  type ModeId,
  type PhasePayload,
  type PhoneToServer,
  type ServerToPhone,
  type ShapeId,
  type Stroke,
} from '@sb/shared';
import { attackOf, characterOf, event, itemOf, modeOf, symbolOf } from './data';
import { DrawPad } from './drawpad';
import { FireButton } from './firebutton';
import { gestureConfig, type GestureConfig } from './fireGesture';
import { Joystick } from './joystick';
import { localScore } from './localScore';
import { changeServer, isNative, nativeHaptic } from './native';
import { serverOrigin } from './server';

// ---------------------------------------------------------------------------
// Browser hygiene: no zoom, no pull-to-refresh, no double-tap zoom
// ---------------------------------------------------------------------------

const isField = (target: EventTarget | null): boolean => target instanceof HTMLInputElement;

for (const name of ['gesturestart', 'gesturechange', 'gestureend']) {
  document.addEventListener(name, (e) => e.preventDefault()); // iOS pinch zoom
}
document.addEventListener(
  'touchmove',
  (e) => {
    if (!isField(e.target)) e.preventDefault(); // pull-to-refresh, rubber banding, pinch
  },
  { passive: false },
);
let lastTouchEnd = 0;
document.addEventListener(
  'touchend',
  (e) => {
    const now = Date.now();
    if (now - lastTouchEnd < 350 && !isField(e.target)) e.preventDefault(); // double-tap zoom
    lastTouchEnd = now;
  },
  { passive: false },
);
document.addEventListener('contextmenu', (e) => e.preventDefault());

// ---------------------------------------------------------------------------
// Storage (may throw in private modes: the game then works without resume)
// ---------------------------------------------------------------------------

const TOKEN_KEY = 'sb.token';
const NAME_KEY = 'sb.name';
const NAME_MAX = 12;

function readStored(key: string): string | undefined {
  try {
    return localStorage.getItem(key) ?? undefined;
  } catch {
    return undefined;
  }
}
function writeStored(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // no resume in this browser session
  }
}

// ---------------------------------------------------------------------------
// DOM helpers
// ---------------------------------------------------------------------------

function el<T extends HTMLElement = HTMLElement>(id: string): T {
  const found = document.getElementById(id);
  if (!found) throw new Error(`#${id} is missing from index.html`);
  return found as T;
}

function h(tag: string, className?: string, text?: string): HTMLElement {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

const socket = connect<ServerToPhone, PhoneToServer>('phone', { origin: serverOrigin() });

let name = readStored(NAME_KEY) ?? '';
/** True once the player has entered a name (or we resumed with a stored name + token). */
let joined = Boolean(name && readStored(TOKEN_KEY));
let serverOffset = 0; // serverNow = Date.now() + serverOffset
let playerColor = '#ffffff';

let phase: PhasePayload | undefined;
let voteModes: ModeId[] | undefined;
let voteEndsAt = 0;
let voted: ModeId | undefined;
let offer: CharacterId[] | undefined;
let picked: CharacterId | undefined;
let me: MePayload | undefined;
let queue: { position: number; startsAt: number } | undefined;
let roundEnd: ServerToPhone['roundEnd'] | undefined;
/** The lobby: my fighter, whether I said ready, and the fighters other people hold. */
let seat: ServerToPhone['lobbyState'] | undefined;
/** Looking at the fighters to change mine (always the case while I have none). */
let choosing = false;
/** Results: who asked for a rematch. */
let rematch: ServerToPhone['rematch'] | undefined;

type View = 'name' | 'lobby' | 'vote' | 'pick' | 'play' | 'results' | 'practice';

const serverNow = (): number => Date.now() + serverOffset;

function send<K extends keyof PhoneToServer & string>(eventName: K, data: PhoneToServer[K]): void {
  socket.send(eventName, data);
}

// ---------------------------------------------------------------------------
// Playing / practice UI (persistent elements)
// ---------------------------------------------------------------------------

const screenEl = el('screen');
const playEl = el('play');
const hint = el('hint');
const popup = el('popup');
const banner = el('hud-loaded'); // in practice mode the HUD middle shows the queue text
const fireEl = el<HTMLButtonElement>('fire');
const pausedEl = el('paused');

const joystick = new Joystick(el('joy-zone'), el('joy-base'), el('joy-knob'), (x, y) => send(Ev.input, { x, y }));

/** The dead zone scales with the screen: the shorter side, because the phone is held in landscape. */
const fireConfig = (): GestureConfig => gestureConfig(event.fire, Math.min(window.innerWidth, window.innerHeight));

const fire = new FireButton(el('fire-zone'), fireEl, el('fire-nub'), fireConfig(), {
  fireDown: () => send(Ev.fireDown, {}),
  aim: (angle) => send(Ev.aim, { angle }),
  fireUp: (angle) => {
    send(Ev.fireUp, angle === undefined ? {} : { angle });
    if (canFire()) buzz(15); // the tick comes with the shot, not with the press
  },
}, () => me?.loaded[0]?.kind !== 'burst');

const padEl = el<HTMLCanvasElement>('pad');
const pad = new DrawPad(padEl, {
  maxStrokes: event.drawing.maxStrokes,
  autoSubmitMs: event.drawing.autoSubmitMs,
  nextStrokeWaitMs: event.drawing.nextStrokeWaitMs,
  expectedStrokes,
  onSubmit: onDrawn,
});

const REJECTION_TEXT: Record<DrawingRejection, string> = {
  empty: 'Draw a shape!',
  too_few_points: 'Draw a shape!',
  too_many_strokes: 'Too many strokes!',
  too_small: 'Draw bigger!',
};

function onDrawn(strokes: Stroke[]): void {
  // A tiny scribble would be stretched to full size by `encodeGlyph`, so it is rejected here, on raw strokes.
  const rejected = checkDrawing(strokes, { width: padEl.clientWidth, height: padEl.clientHeight }, event.drawing);
  if (rejected) {
    showPopup(REJECTION_TEXT[rejected], 'fizzle');
    return;
  }
  const glyph = encodeGlyph(strokes, event.drawing.pointsPerStroke);
  if (view === 'play') {
    if (!me) return;
    send(Ev.draw, { glyph, localScore: localScore(glyph, me.targetShape, me.character) });
  } else if (view === 'practice') {
    send(Ev.practiceDraw, { glyph });
  }
}

function showPopup(text: string, kind: '' | 'perfect' | 'fizzle'): void {
  popup.textContent = text;
  popup.className = 'popup';
  void popup.offsetWidth; // restart the CSS animation
  popup.className = `popup show ${kind}`;
}

function scoreText(score: number): string {
  return `${Math.round(score)}!`;
}

function isPerfect(score: number): boolean {
  return score >= event.scoring.difficulties[event.difficulty].perfectAt;
}

function buzz(ms: number): void {
  // Optional: Android only, iOS has no vibration API.
  if (isNative()) nativeHaptic(ms >= 40);
  else if ('vibrate' in navigator) navigator.vibrate(ms);
}

socket.on(Ev.drawResult, ({ score, fizzle }) => {
  if (fizzle) {
    showPopup(`${Math.round(score)}`, 'fizzle');
    buzz(60);
  } else {
    showPopup(scoreText(score), isPerfect(score) ? 'perfect' : '');
    buzz(20);
  }
});
socket.on(Ev.practiceResult, ({ score }) => {
  showPopup(scoreText(score), isPerfect(score) ? 'perfect' : '');
});

/** Arrows for a short clip; a long one (ammoMultiplier) as a count, so it still fits on the button. */
function ammoStrip(charges: number, max: number): string {
  if (max > 8) return `▶ ${Math.max(0, charges)}/${max}`;
  return '▶'.repeat(Math.max(0, charges)) + '▷'.repeat(Math.max(0, max - charges));
}

function formatClock(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

let lastHp = Infinity;
let shownItems = '';

/** The row of item chips under the HUD: one per kind, with how many the player holds. */
function updateItems(): void {
  const held = view === 'play' ? (me?.items ?? []) : [];
  const key = held.map(({ id, count }) => `${id}:${count}`).join();
  if (key === shownItems) return;
  if (key !== '') buzz(30); // a new item landed
  shownItems = key;
  el('hud-items').replaceChildren(
    ...held.map(({ id, count }) => {
      const item = itemOf(id);
      const chip = h('span', 'item-chip');
      chip.title = item ? `${item.name}: ${item.description}` : id;
      chip.append(h('span', 'item-icon', item?.icon ?? '?'));
      if (count > 1) chip.append(h('span', 'item-count', `x${count}`));
      return chip;
    }),
  );
}

function updateHud(): void {
  const hpFill = el('hp-fill');
  if (!me) {
    hpFill.style.width = '100%';
    el('hud-name').textContent = '';
    el('hud-loaded').textContent = '';
    hint.textContent = '';
    updateItems();
    updateFire();
    return;
  }
  updateItems();
  if (me.hp < lastHp) buzz(50); // got hit
  lastHp = me.hp;
  hpFill.style.width = `${Math.max(0, Math.min(100, (me.hp / me.maxHp) * 100))}%`;
  const character = characterOf(me.character);
  el('hud-name').textContent = character?.name ?? me.character;
  el('hud-name').style.color = character?.color ?? '#fff';
  const boost = me.boostUntil !== undefined && me.boostUntil > serverNow() ? ' BOOST' : '';
  el('hud-loaded').textContent =
    me.loaded
      .map((a) => `${symbolOf(a.shape)} ${a.kind === 'stack' ? `x${a.charges}` : ammoStrip(a.charges, a.maxCharges)}`)
      .join('   ') + boost;
  hint.textContent = symbolOf(me.targetShape);
  updateFire();
}

/** Something is loaded and FIRE is not blinded, as far as this phone knows (`me` is up to 100 ms old). */
function canFire(): boolean {
  const blinded = me?.blindedUntil !== undefined && me.blindedUntil > serverNow();
  return view === 'play' && Boolean(me?.loaded[0]) && !blinded;
}

function updateFire(): void {
  const front = me?.loaded[0];
  const ready = canFire();
  // Grey is only a look. The button always takes the press and the server decides: `me` lags the server by up
  // to 100 ms, and a press right after a drawing must not be lost.
  fireEl.classList.toggle('off', !ready);
  fireEl.setAttribute('aria-disabled', String(!ready));
  el('fire-label').textContent = front && front.kind === 'stack' ? `x${front.charges}` : '';
  el('fire-ammo').textContent = front && front.kind === 'burst' ? ammoStrip(front.charges, front.maxCharges) : '';
}

function updateTimers(): void {
  if (view === 'play') {
    const endsAt = phase?.phase === 'playing' ? phase.endsAt : 0;
    // Paused: the clock stands still (the server pushes `endsAt` back when the round goes on).
    if (!phase?.paused) el('hud-timer').textContent = endsAt ? formatClock(endsAt - serverNow()) : '';
    updateFire(); // a blind effect ends on its own
  } else if (view === 'practice') {
    el('hud-timer').textContent = '';
    banner.textContent = practiceBanner();
  }
  for (const node of screenEl.querySelectorAll<HTMLElement>('[data-ends]')) {
    node.textContent = formatClock(Number(node.dataset.ends) - serverNow());
  }
  // The lobby's auto-start: whole seconds, counting down to the round.
  for (const node of screenEl.querySelectorAll<HTMLElement>('[data-count]')) {
    const left = Math.max(0, Math.ceil((Number(node.dataset.count) - serverNow()) / 1000));
    node.textContent = `Starting in ${left}`;
  }
}
setInterval(updateTimers, 250);

function practiceBanner(): string {
  if (queue) {
    if (!queue.startsAt) return `Queue #${queue.position} - next game after this round. Practice below!`; // endless round
    const wait = queue.startsAt - serverNow();
    return `Queue #${queue.position} - next game in ~${formatClock(wait)}. Practice below!`;
  }
  if (picked) return 'Get ready! Practice while you wait';
  return 'Waiting for the next round. Practice below!';
}

function practiceShapeId(): ShapeId | undefined {
  const id = me?.character ?? picked ?? event.enabledCharacters[0];
  return id ? characterOf(id)?.base : undefined;
}

function practiceShape(): string {
  const base = practiceShapeId();
  return base ? symbolOf(base) : '';
}

/** Strokes of the shape the player is drawing right now (the practice shape in the queue). */
function expectedStrokes(): number {
  const shape = view === 'play' ? me?.targetShape : practiceShapeId();
  return (shape ? attackOf(shape)?.strokes : undefined) ?? 1;
}

// ---------------------------------------------------------------------------
// Screens
// ---------------------------------------------------------------------------

function currentView(): View {
  if (!joined) return 'name';
  const p = phase?.phase;
  if (p === 'vote' && voteModes) return 'vote';
  if (p === 'attract' && seat) return 'lobby';
  if (offer && !picked && p === 'playing') return 'pick';
  if (p === 'playing' && (me || picked)) return 'play';
  if (p === 'results' && roundEnd) return 'results';
  return 'practice';
}

let view: View = 'name';
let viewKey = '';

/** Rebuild the UI only when something that shows on the current screen changed. */
function render(): void {
  const next = currentView();
  const key = [
    next,
    next === 'vote' ? `${voteModes?.join()}|${voted}` : '',
    next === 'pick' ? `${offer?.join()}` : '',
    next === 'lobby' ? `${choosing}|${seat?.character}|${seat?.ready}|${seat?.taken.join()}|${phase?.endsAt}` : '',
    next === 'results' ? `${roundEnd?.rank}|${roundEnd?.tip}|${rematch?.again}|${rematch?.count}|${rematch?.of}` : '',
  ].join('#');
  if (key === viewKey) return;
  const changed = next !== view;
  viewKey = key;
  view = next;

  if (changed) {
    joystick.release();
    fire.cancel();
    pad.reset();
  }

  const playing = next === 'play' || next === 'practice';
  playEl.hidden = !playing;
  screenEl.hidden = playing;
  playEl.dataset.mode = next === 'practice' ? 'practice' : 'play';
  if (playing) joystick.rest();
  if (playing) {
    pad.enabled = true;
    hint.textContent = next === 'practice' ? practiceShape() : me ? symbolOf(me.targetShape) : '';
    if (next === 'practice') {
      el('hud-name').textContent = name;
      el('hud-name').style.color = playerColor;
      el('hud-loaded').textContent = '';
      el('hp-fill').style.width = '100%';
      updateItems();
    } else {
      updateHud();
    }
    updateFire();
    updateTimers();
    return;
  }
  screenEl.replaceChildren(...buildScreen(next));
  updateTimers();
}

function buildScreen(next: View): HTMLElement[] {
  switch (next) {
    case 'name':
      return nameScreen();
    case 'lobby':
      return seat?.character && !choosing ? readyScreen(seat.character, seat.ready) : chooseScreen();
    case 'vote':
      return voteScreen();
    case 'pick':
      return pickScreen();
    case 'results':
      return resultsScreen();
    default:
      return [];
  }
}

function nameScreen(): HTMLElement[] {
  const form = h('form', 'name-form') as HTMLFormElement;
  const input = h('input', 'name-input') as HTMLInputElement;
  input.type = 'text';
  input.placeholder = 'Your name';
  input.maxLength = NAME_MAX;
  input.autocomplete = 'off';
  input.autocapitalize = 'words';
  input.spellcheck = false;
  input.enterKeyHint = 'go';
  input.value = name;
  const button = h('button', 'btn', 'Join') as HTMLButtonElement;
  button.type = 'submit';
  form.append(input, button);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const entered = input.value.trim().slice(0, NAME_MAX);
    if (!entered) {
      input.focus();
      return;
    }
    input.blur();
    name = entered;
    writeStored(NAME_KEY, name);
    joined = true;
    sendJoin();
    requestWakeLock();
    render();
  });
  const nodes = [h('h1', undefined, event.eventName), h('p', 'muted', 'Draw the code. Win the brawl.'), form];
  const extra = nameScreenExtra();
  if (extra) nodes.push(extra);
  return nodes;
}

/** One small line under the form: app link (Android browser), Add to Home Screen (iOS Safari) or Change server (app). */
function nameScreenExtra(): HTMLElement | undefined {
  if (isNative()) {
    const change = h('button', 'link-btn', 'Change server') as HTMLButtonElement;
    change.type = 'button';
    change.addEventListener('click', changeServer);
    return change;
  }
  const ua = navigator.userAgent;
  if (/Android/i.test(ua)) {
    const link = h('a', 'link-btn', 'Get the Android app') as HTMLAnchorElement;
    link.href = '/app.apk';
    link.setAttribute('download', 'syntax-brawl.apk');
    return link;
  }
  const iOS = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const standalone = (navigator as Navigator & { standalone?: boolean }).standalone === true;
  if (iOS && !standalone) return h('p', 'muted small-hint', 'Tip: Share > Add to Home Screen for fullscreen play');
  return undefined;
}

function voteScreen(): HTMLElement[] {
  const row = h('div', 'row');
  for (const id of voteModes ?? []) {
    const mode = modeOf(id);
    const card = h('button', `card${voted === id ? ' chosen' : ''}`) as HTMLButtonElement;
    card.type = 'button';
    card.append(h('span', 'name', mode?.name ?? id), h('span', 'small', mode?.description ?? ''));
    card.addEventListener('click', () => {
      voted = id;
      send(Ev.vote, { mode: id });
      viewKey = '';
      render();
    });
    row.append(card);
  }
  const timer = h('p', 'timer');
  timer.dataset.ends = String(voteEndsAt);
  return [h('h2', undefined, 'Vote for the next mode'), row, timer];
}

/** The fighter on its pedestal, rendered from the big screen's model (apps/screen/tests/portraits.gd). */
const portraitUrl = (id: CharacterId): string => `/portraits/${id}.png`;

/** A fighter's card: the portrait on its pedestal, the stylized name, the two-word tagline. */
function heroCard(tag: 'button' | 'div', id: CharacterId, index: number, extraClass = ''): HTMLElement {
  const character = characterOf(id);
  const attack = character ? attackOf(character.base) : undefined;
  const card = h(tag, `card hero ${extraClass}`.trim());
  if (card instanceof HTMLButtonElement) card.type = 'button';
  card.style.setProperty('--card', character?.color ?? '#fff');
  card.style.setProperty('--i', String(index)); // the cards rise one after another
  const stage = h('span', 'hero-stage');
  const portrait = h('img', 'hero-img') as HTMLImageElement;
  portrait.src = portraitUrl(id);
  portrait.alt = '';
  portrait.draggable = false;
  // No picture (a new character without a render yet): its attack symbol stands in.
  portrait.addEventListener('error', () => portrait.replaceWith(h('span', 'hero-sym', attack?.symbol ?? '?')));
  stage.append(portrait);
  card.append(
    stage,
    h('span', 'hero-name', character?.name ?? id),
    h('span', 'hero-tag', character?.tagline ?? ''),
    h('span', 'hero-attack', attack ? `${attack.symbol}  ${attack.name}` : ''),
  );
  return card;
}

/** Lobby, no fighter yet (or changing it): every fighter of the event; the ones other people hold are greyed out. */
function chooseScreen(): HTMLElement[] {
  const grid = h('div', 'pick-grid');
  const taken = seat?.taken ?? [];
  for (const [index, id] of event.enabledCharacters.entries()) {
    const mine = seat?.character === id;
    const gone = taken.includes(id);
    const card = heroCard('button', id, index, `mini${mine ? ' chosen' : ''}${gone ? ' taken' : ''}`) as HTMLButtonElement;
    card.disabled = gone;
    if (gone) card.append(h('span', 'hero-taken', 'Taken'));
    card.addEventListener('click', () => {
      choosing = false;
      if (!mine) send(Ev.pickCharacter, { id });
      render();
    });
    grid.append(card);
  }
  return [h('h2', 'pick-title', 'Choose your fighter'), grid];
}

/**
 * Lobby, fighter chosen: READY and a way to change the fighter. Once everybody is ready the server counts down
 * (the attract `endsAt`) and the game starts on its own; the host can also start it sooner from the big screen.
 */
function readyScreen(id: CharacterId, ready: boolean): HTMLElement[] {
  const side = h('div', 'lobby-side');
  const readyBtn = h('button', `btn ready-btn${ready ? ' on' : ''}`, ready ? 'Ready ✓' : 'Ready') as HTMLButtonElement;
  readyBtn.type = 'button';
  readyBtn.addEventListener('click', () => send(Ev.ready, { ready: !ready }));
  const change = h('button', 'btn ghost', 'Change fighter') as HTMLButtonElement;
  change.type = 'button';
  change.addEventListener('click', () => {
    if (ready) send(Ev.ready, { ready: false }); // not ready while choosing again
    choosing = true;
    render();
  });
  const startsAt = phase?.phase === 'attract' ? phase.endsAt : 0;
  side.append(h('p', 'lobby-name', name), readyBtn);
  if (startsAt > 0) {
    const countdown = h('p', 'lobby-countdown');
    countdown.dataset.count = String(startsAt);
    side.append(countdown);
  } else {
    side.append(h('p', 'muted small-hint', ready ? 'Waiting for everyone to be ready...' : 'Tap READY when you want to play'));
  }
  side.append(change);
  const row = h('div', 'lobby-row');
  row.append(heroCard('div', id, 0, 'big'), side);
  return [row];
}

/** A late joiner of a running round picks from what is left. */
function pickScreen(): HTMLElement[] {
  const row = h('div', 'row pick-row');
  for (const [index, id] of (offer ?? []).entries()) {
    const card = heroCard('button', id, index);
    card.addEventListener('click', () => {
      picked = id;
      offer = undefined;
      send(Ev.pickCharacter, { id });
      render();
    });
    row.append(card);
  }
  const timer = h('p', 'timer');
  timer.dataset.ends = String(phase?.endsAt ?? 0);
  return [h('h2', 'pick-title', 'Choose your fighter'), row, timer];
}

function resultsScreen(): HTMLElement[] {
  const end = roundEnd;
  if (!end) return [];
  const tipPhase = false;
  const stats = h('div', 'stats');
  for (const [label, value] of [
    ['rank', `#${end.rank}`],
    ['KOs', String(end.kos)],
    ['best score', String(Math.round(end.bestScore))],
  ] as const) {
    const stat = h('div', 'stat');
    stat.append(h('b', undefined, value), h('span', undefined, label));
    stats.append(stat);
  }
  const nodes = [h('h2', undefined, tipPhase ? 'IDE tip' : 'Round over')];
  if (!tipPhase) nodes.push(h('p', 'big', `#${end.rank}`), stats);
  if (end.tip) nodes.push(h('div', tipPhase ? 'tip tip-big' : 'tip', end.tip));
  // Play again needs every player; one RETURN TO LOBBY takes everybody back (to swap people in).
  const again = h('button', `btn${rematch?.again ? ' on' : ''}`) as HTMLButtonElement;
  again.type = 'button';
  again.disabled = rematch?.again === true;
  again.textContent = rematch ? `${rematch.again ? 'Waiting' : 'Play again'}  ${rematch.count}/${rematch.of}` : 'Play again';
  again.addEventListener('click', () => send(Ev.playAgain, {}));
  const lobby = h('button', 'btn ghost', 'Return to lobby') as HTMLButtonElement;
  lobby.type = 'button';
  lobby.addEventListener('click', () => send(Ev.toLobby, {}));
  const actions = h('div', 'end-actions');
  actions.append(again, lobby);
  nodes.push(actions);
  return nodes;
}

// ---------------------------------------------------------------------------
// Network
// ---------------------------------------------------------------------------

function sendJoin(): void {
  if (!joined || !name) return;
  // Per PROTOCOL.md: resend `join` with the stored token after every (re)connect.
  send(Ev.join, { name, token: readStored(TOKEN_KEY) });
}

const conn = el('conn');
function onStatus(status: ConnectionStatus): void {
  conn.hidden = status === 'connected' || !joined;
  conn.textContent = status === 'closed' ? 'disconnected' : 'reconnecting...';
  if (status === 'connected') sendJoin();
  else joystick.release();
}
socket.onStatus(onStatus);

socket.on(Ev.welcome, ({ token, color, serverTime }) => {
  writeStored(TOKEN_KEY, token);
  playerColor = color;
  serverOffset = serverTime - Date.now();
  conn.hidden = true;
});

socket.on(Ev.phase, (payload) => {
  const changed = phase?.phase !== payload.phase;
  phase = payload;
  // The operator paused the round on the big screen: nothing moves, so let go of the stick and the button.
  const paused = payload.paused === true;
  if (paused && pausedEl.hidden) {
    joystick.release();
    fire.cancel();
    pad.reset();
  }
  pausedEl.hidden = !paused;
  if (changed) {
    switch (payload.phase) {
      case 'attract':
        voteModes = offer = picked = me = queue = roundEnd = voted = rematch = undefined;
        choosing = false;
        break;
      case 'vote':
        offer = picked = me = queue = roundEnd = voted = undefined;
        break;
      case 'pick':
        voteModes = offer = picked = me = queue = roundEnd = undefined;
        break;
      case 'playing':
        voteModes = roundEnd = rematch = undefined;
        if (me) me = undefined; // a rematch: wait for the new round's first `me`
        break;
      case 'results':
        voteModes = offer = queue = undefined;
        break;
      default:
        break;
    }
  }
  viewKey = changed ? '' : viewKey;
  render();
});
socket.on(Ev.voteStart, ({ modes, endsAt }) => {
  voteModes = modes;
  voteEndsAt = endsAt;
  render();
});
socket.on(Ev.offer, ({ characters }) => {
  offer = characters;
  picked = undefined;
  queue = undefined;
  render();
});
socket.on(Ev.lobbyState, (payload) => {
  seat = payload;
  render();
});
socket.on(Ev.rematch, (payload) => {
  rematch = payload;
  render();
});
socket.on(Ev.queue, (payload) => {
  queue = payload;
  render();
});
socket.on(Ev.me, (payload) => {
  me = payload;
  offer = undefined;
  queue = undefined;
  picked = undefined;
  render();
  if (view === 'play') updateHud();
});
socket.on(Ev.roundEnd, (payload) => {
  roundEnd = payload;
  render();
});

// ---------------------------------------------------------------------------
// Lifecycle: locked screen, tab switch, wake lock
// ---------------------------------------------------------------------------

type WakeLockSentinelLike = { release(): Promise<void> };
let wakeLock: WakeLockSentinelLike | undefined;
function requestWakeLock(): void {
  const nav = navigator as Navigator & { wakeLock?: { request(type: 'screen'): Promise<WakeLockSentinelLike> } };
  nav.wakeLock?.request('screen').then(
    (lock) => {
      wakeLock = lock;
    },
    () => undefined, // refused (battery saver): not needed for the game to work
  );
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    joystick.release();
    fire.cancel();
    wakeLock = undefined;
  } else if (joined) {
    requestWakeLock();
  }
});
window.addEventListener('blur', () => {
  joystick.release();
  fire.cancel();
});
// A first touch is a user gesture: good moment to ask for the wake lock again.
document.addEventListener('pointerdown', () => joined && !wakeLock && requestWakeLock(), { once: true });

window.addEventListener('resize', () => {
  joystick.rest();
  fire.setConfig(fireConfig());
});

onStatus(socket.status);
render();
