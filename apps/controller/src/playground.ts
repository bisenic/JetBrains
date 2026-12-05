// The tester's panel: change fighter, change mode, let bugs in, heal, boost. Dev only.
//
// It talks to the server over HTTP (`/api/playground`, apps/server/src/playgroundApi.ts), not over the game's
// WebSocket, and it builds its own DOM. So main.ts and the phone <-> server contract know nothing about it:
// when the server answers 404 (every booth server does) nothing is added to the page at all.
import type { CharacterId, ModeId } from '@sb/shared';
import { attackOf, characterOf, modeOf, symbolOf } from './data';
import { serverOrigin } from './server';
import './playground.css';

/** Mirrors `PlaygroundState` in apps/server/src/game/playground.ts. */
interface State {
  active: boolean;
  mode?: ModeId;
  modes: ModeId[];
  characters: CharacterId[];
  character?: CharacterId;
  boost: boolean;
  bugs: number;
}

type Action =
  | { action: 'enter' | 'clearBugs' | 'heal' | 'boost' | 'exit' }
  | { action: 'character'; id: CharacterId }
  | { action: 'mode'; mode: ModeId }
  | { action: 'bugs'; count: number };

const TOKEN_KEY = 'sb.token'; // written by main.ts on `welcome`
const REFRESH_MS = 2000;
const BUG_COUNTS = [1, 5, 20] as const;

/** In the Android app the page does not come from the game server: use the server the player chose. */
const url = `${(serverOrigin() ?? '').replace(/^ws/, 'http')}/api/playground`;

function token(): string {
  try {
    return localStorage.getItem(TOKEN_KEY) ?? '';
  } catch {
    return '';
  }
}

async function request(action?: Action): Promise<State> {
  const response = action
    ? await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ token: token(), ...action }),
      })
    : await fetch(`${url}?token=${encodeURIComponent(token())}`);
  if (response.status === 403) throw new Error('Join the game first');
  if (!response.ok) throw new Error(`Server said ${response.status}`);
  return (await response.json()) as State;
}

function h<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function button(className: string, text: string, onTap: () => void): HTMLButtonElement {
  const node = h('button', className, text);
  node.type = 'button';
  node.addEventListener('click', onTap);
  return node;
}

function start(first: State): void {
  let state = first;
  let open = false;
  let note = '';
  let timer: ReturnType<typeof setInterval> | undefined;

  const toggle = button('pg-toggle', '🧪', () => setOpen(!open));
  toggle.setAttribute('aria-label', 'Playground');
  const panel = h('div', 'pg-panel');
  panel.hidden = true;
  // main.ts stops every touchmove (no page scroll) and the second of two quick taps (no double-tap zoom).
  // Inside the panel the list scrolls and quick taps (+5, +5, +5 bugs) all count.
  for (const type of ['touchmove', 'touchend']) panel.addEventListener(type, (e) => e.stopPropagation());
  document.body.classList.add('pg-available'); // the HUD leaves room for the button
  document.body.append(toggle, panel);

  function setOpen(next: boolean): void {
    open = next;
    panel.hidden = !open;
    toggle.classList.toggle('open', open);
    clearInterval(timer);
    if (!open) return;
    note = '';
    render();
    void run(); // the picture on the panel may be old
    timer = setInterval(() => void run(), REFRESH_MS);
  }

  /** Send an action (or just ask for the state) and show what the server answered. */
  async function run(action?: Action): Promise<boolean> {
    try {
      state = await request(action);
      note = '';
    } catch (error) {
      note = error instanceof TypeError ? 'No connection to the server' : error instanceof Error ? error.message : 'Failed';
    }
    render();
    return note === '';
  }

  function section(title: string, ...nodes: HTMLElement[]): HTMLElement {
    const row = h('div', 'pg-row');
    const items = h('div', 'pg-items');
    items.append(...nodes);
    row.append(h('span', 'pg-label', title), items);
    return row;
  }

  function fighterChip(id: CharacterId): HTMLElement {
    const character = characterOf(id);
    const chip = button(`pg-chip pg-fighter${state.character === id && state.active ? ' on' : ''}`, '', () => {
      // The usual reason to open the panel: switch and get straight back to the pad.
      void run({ action: 'character', id }).then((ok) => ok && setOpen(false));
    });
    chip.style.setProperty('--card', character?.color ?? '#fff');
    const portrait = h('img', 'pg-face');
    portrait.src = `/portraits/${id}.png`;
    portrait.alt = '';
    portrait.draggable = false;
    portrait.addEventListener('error', () => portrait.remove());
    const shapes = character ? `${symbolOf(character.base)}  ${symbolOf(character.boost)}` : '';
    const text = h('span', 'pg-chip-text');
    text.append(h('b', '', character?.name ?? id), h('small', '', shapes));
    chip.title = character ? `${attackOf(character.base)?.name ?? ''} / ${attackOf(character.boost)?.name ?? ''}` : id;
    chip.append(portrait, text);
    return chip;
  }

  function render(): void {
    if (!open) return;
    const mode = state.mode ? (modeOf(state.mode)?.name ?? state.mode) : '';
    const title = h('div', 'pg-head');
    title.append(
      h('b', 'pg-title', 'Playground'),
      h('span', 'pg-status', state.active ? `${mode} · ${state.bugs} bug${state.bugs === 1 ? '' : 's'}` : 'off: pick a fighter to start'),
      h('span', 'pg-note', note),
    );

    const modes = state.modes.map((id) =>
      button(`pg-chip${state.active && state.mode === id ? ' on' : ''}`, modeOf(id)?.name ?? id, () => void run({ action: 'mode', mode: id })),
    );
    const bugs = [
      ...BUG_COUNTS.map((count) => button('pg-chip', `🐛 +${count}`, () => void run({ action: 'bugs', count }))),
      button('pg-chip', 'Clear', () => void run({ action: 'clearBugs' })),
    ];
    const self = [
      button('pg-chip', 'Heal', () => void run({ action: 'heal' })),
      button(`pg-chip${state.boost ? ' on' : ''}`, state.boost ? 'Boost: ON' : 'Boost: off', () => void run({ action: 'boost' })),
      state.active
        ? button('pg-chip pg-exit', 'Exit to lobby', () => void run({ action: 'exit' }))
        : button('pg-chip pg-enter', 'Start', () => void run({ action: 'enter' }).then((ok) => ok && setOpen(false))),
    ];

    const scroll = panel.scrollTop;
    panel.replaceChildren(
      title,
      section('Fighter', ...state.characters.map(fighterChip)),
      section('Mode', ...modes),
      section('Bugs', ...bugs),
      section('Me', ...self),
    );
    panel.scrollTop = scroll;
  }
}

// 404 = this server has no playground (the booth): the phone stays exactly as it is.
request().then(start, () => undefined);
