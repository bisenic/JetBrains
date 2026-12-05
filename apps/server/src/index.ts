import QRCode from 'qrcode';
import { startApp } from './app';
import { loadTemplates } from '@sb/shared/node';
import { dataDir, loadData } from './data';
import { recognizerScorer } from './scorer';

const dev = process.argv.includes('--dev');
const port = Number(process.env.PORT ?? 3000);

try {
  // Bad data must stop the server here, not break a round later.
  const data = loadData();
  const templates = loadTemplates(dataDir());
  // A shape without templates always fizzles: refuse to start rather than hand a player a dead attack.
  const missing = data.event.enabledCharacters
    .flatMap((id) => [data.characters[id].base, data.characters[id].boost])
    .filter((shape) => (templates[shape]?.length ?? 0) === 0);
  if (missing.length > 0) {
    throw new Error(`No templates in data/templates for: ${missing.join(', ')}. Record them at /calibrate (pnpm dev).`);
  }
  const app = await startApp({ port, dev, data, scorer: recognizerScorer(templates) });
  const qr = await QRCode.toString(app.joinUrl, { type: 'terminal', small: true });
  console.log(
    [
      '',
      `  Syntax Brawl server${dev ? ' (dev)' : ''}`,
      '',
      `  Phones  ${app.joinUrl}`,
      `  Admin   ${app.adminUrl}`,
      `  Screen  ${app.screenUrl}`,
      '',
      qr,
    ].join('\n'),
  );
} catch (error) {
  // Fail loudly: a half-started booth server is worse than none.
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
