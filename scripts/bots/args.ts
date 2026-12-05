export interface BotOptions {
  count: number;
  url: string;
  /** 0 = run until Ctrl+C. */
  seconds: number;
  seed: number;
  fireMs: number;
  drawMs: number;
  /** 1 = the bots' own screen connection starts each round from the lobby; 0 = leave that to the operator (Esc). */
  start: number;
}

export const DEFAULT_OPTIONS: BotOptions = {
  count: 6,
  url: 'ws://127.0.0.1:3000',
  seconds: 0,
  seed: 1,
  fireMs: 900,
  drawMs: 1500,
  start: 1,
};

const NUMBER_FLAGS = {
  '--count': 'count',
  '--seconds': 'seconds',
  '--seed': 'seed',
  '--fire-ms': 'fireMs',
  '--draw-ms': 'drawMs',
  '--start': 'start',
} as const;

/** Parses `--count 30 --url ws://host:3000 ...` (also `--count=30`). Throws an Error with a readable message. */
export function parseArgs(argv: readonly string[]): BotOptions {
  const options: BotOptions = { ...DEFAULT_OPTIONS };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i] ?? '';
    if (arg === '--') continue; // `pnpm bots -- --count 30`
    const eq = arg.indexOf('=');
    const flag = eq === -1 ? arg : arg.slice(0, eq);
    const value = eq === -1 ? argv[++i] : arg.slice(eq + 1);
    if (value === undefined) throw new Error(`${flag} needs a value`);
    if (flag === '--url') {
      if (!/^wss?:\/\//.test(value)) throw new Error(`--url must start with ws:// or wss://, got "${value}"`);
      options.url = value.replace(/\/+$/, '');
      continue;
    }
    const key = (NUMBER_FLAGS as Record<string, keyof BotOptions | undefined>)[flag];
    if (!key) throw new Error(`unknown argument "${flag}"`);
    const n = Number(value);
    if (!Number.isFinite(n) || n < 0) throw new Error(`${flag} needs a number >= 0, got "${value}"`);
    (options[key] as number) = key === 'count' ? Math.floor(n) : n;
  }
  if (options.count < 1) throw new Error('--count must be at least 1');
  return options;
}
