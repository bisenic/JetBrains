// Entry point. On the web it just starts the controller. Inside the Android app the page comes from the APK, so
// it first asks which server to play on and hands the WebSocket origin to main.ts.
import { isNative, pickServer } from './native';
import { setServerOrigin } from './server';

async function start(): Promise<void> {
  if (isNative()) setServerOrigin((await pickServer()).ws);
  await import('./main');
  void import('./playground'); // the tester's panel: adds itself only when the server has the playground
}

void start();
