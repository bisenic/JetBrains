import QRCode from 'qrcode';
import { startApp } from './app';

const dev = process.argv.includes('--dev');
const port = Number(process.env.PORT ?? 3000);

try {
  const app = await startApp({ port, dev });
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
