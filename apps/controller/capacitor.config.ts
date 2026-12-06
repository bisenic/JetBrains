import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'dev.jetpit.controller',
  appName: 'JetPit',
  webDir: 'dist',
  server: {
    // The page is served from http://localhost inside the WebView, so ws:// to the LAN server is not mixed content.
    androidScheme: 'http',
    cleartext: true,
  },
  android: { allowMixedContent: true },
};

export default config;
