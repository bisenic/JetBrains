// App-only extras. Everything here is behind `isNative()`: the plain web page never calls into a plugin, so iOS
// Safari and Android Chrome behave exactly as before. Landscape lock, immersive fullscreen and keep-awake are done
// natively in MainActivity.java / AndroidManifest.xml.
import { Capacitor } from '@capacitor/core';
import { parseServer, SERVER_KEY, type ServerTarget } from './serverOrigin';

export const isNative = (): boolean => Capacitor.isNativePlatform();

export function savedServer(): ServerTarget | undefined {
  try {
    const saved = localStorage.getItem(SERVER_KEY);
    return saved ? parseServer(saved) : undefined;
  } catch {
    return undefined;
  }
}

function saveServer(target: ServerTarget): void {
  try {
    localStorage.setItem(SERVER_KEY, target.http);
  } catch {
    // not remembered
  }
}

/** Forget the server and show the picker again. */
export function changeServer(): void {
  try {
    localStorage.removeItem(SERVER_KEY);
  } catch {
    // ignore
  }
  location.reload();
}

let hapticsPlugin: Promise<typeof import('@capacitor/haptics')> | undefined;

/** Light tap. No-op on the web (the page keeps using the optional navigator.vibrate). */
export function nativeHaptic(heavy = false): void {
  if (!isNative()) return;
  hapticsPlugin ??= import('@capacitor/haptics');
  hapticsPlugin
    .then(({ Haptics, ImpactStyle }) => Haptics.impact({ style: heavy ? ImpactStyle.Medium : ImpactStyle.Light }))
    .catch(() => undefined);
}

async function scanQr(): Promise<string | undefined> {
  const { BarcodeScanner, BarcodeFormat } = await import('@capacitor-mlkit/barcode-scanning');
  const permission = await BarcodeScanner.requestPermissions();
  if (permission.camera !== 'granted' && permission.camera !== 'limited') throw new Error('Camera permission denied');
  const { barcodes } = await BarcodeScanner.scan({ formats: [BarcodeFormat.QrCode] });
  return barcodes[0]?.rawValue;
}

/** First screen of the app: scan the booth QR or type the address. Resolves with the chosen server. */
export function pickServer(): Promise<ServerTarget> {
  const remembered = savedServer();
  if (remembered) return Promise.resolve(remembered);

  return new Promise((resolve) => {
    const root = document.createElement('section');
    root.className = 'server-pick';
    root.innerHTML = `
      <h1>Syntax Brawl</h1>
      <p class="muted">Join the game at the booth</p>
      <button type="button" class="btn" data-scan>Scan booth QR</button>
      <form class="name-form" data-form>
        <input class="name-input" type="text" inputmode="url" autocomplete="off" autocapitalize="off"
               spellcheck="false" placeholder="or type the IP, e.g. 192.168.1.20" />
        <button type="submit" class="btn">Go</button>
      </form>
      <p class="muted" data-msg></p>`;
    document.body.append(root);
    const msg = root.querySelector<HTMLElement>('[data-msg]')!;
    const input = root.querySelector<HTMLInputElement>('input')!;

    const choose = (raw: string | undefined): void => {
      const target = raw ? parseServer(raw) : undefined;
      if (!target) {
        msg.textContent = raw ? 'That is not a game address.' : 'Nothing scanned.';
        return;
      }
      saveServer(target);
      root.remove();
      resolve(target);
    };

    root.querySelector('[data-scan]')!.addEventListener('click', () => {
      msg.textContent = '';
      scanQr().then(choose, (error: unknown) => {
        msg.textContent = error instanceof Error ? error.message : 'Scan failed, type the IP instead.';
      });
    });
    root.querySelector('[data-form]')!.addEventListener('submit', (e) => {
      e.preventDefault();
      choose(input.value);
    });
  });
}
