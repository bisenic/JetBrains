import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Express } from 'express';

/** Where `pnpm android:build` puts the Android app. Not committed. */
export const APK_PATH = fileURLToPath(new URL('../../controller/android/syntax-brawl.apk', import.meta.url));

/** `GET /app.apk`: the Android app if it has been built, otherwise 404. Checked per request, so a rebuild needs no restart. */
export function registerApk(web: Express, file: string = APK_PATH): void {
  web.get('/app.apk', (_req, res) => {
    if (!existsSync(file)) {
      res.status(404).type('text').send('The Android app is not built. Run `pnpm android:build`.');
      return;
    }
    res.download(file, 'syntax-brawl.apk', { headers: { 'Content-Type': 'application/vnd.android.package-archive' } });
  });
}
