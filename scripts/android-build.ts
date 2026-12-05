// pnpm android:build [--debug]
// Builds the controller, syncs Capacitor, assembles the APK with Gradle and copies it to
// apps/controller/android/syntax-brawl.apk (the file the server serves at /app.apk).
// Release when apps/controller/android/keystore.properties exists, otherwise debug-signed.
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const controller = join(root, 'apps/controller');
const android = join(controller, 'android');
const windows = process.platform === 'win32';

function javaHome(): string | undefined {
  if (process.env.JAVA_HOME && existsSync(process.env.JAVA_HOME)) return process.env.JAVA_HOME;
  for (const base of ['C:/Program Files/Eclipse Adoptium', 'C:/Program Files/Java', '/usr/lib/jvm', '/Library/Java/JavaVirtualMachines']) {
    if (!existsSync(base)) continue;
    const jdk = readdirSync(base).find((name) => /(jdk|temurin).*(2[1-9]|[3-9]\d)/i.test(name));
    if (jdk) return join(base, jdk);
  }
  return undefined;
}

function run(command: string, args: string[], cwd: string, env: NodeJS.ProcessEnv = process.env): void {
  console.log(`\n> ${command} ${args.join(' ')}   (${cwd})`);
  const result = spawnSync(command, args, { cwd, env, stdio: 'inherit', shell: windows });
  if (result.status !== 0) {
    console.error(`\nandroid:build failed at: ${command} ${args.join(' ')}`);
    process.exit(result.status ?? 1);
  }
}

const env: NodeJS.ProcessEnv = { ...process.env };
const jdk = javaHome();
if (jdk) env.JAVA_HOME = jdk;
else console.warn('JAVA_HOME is not set and no JDK 21+ was found: Gradle needs one (install Temurin 21).');
if (!env.ANDROID_HOME && !env.ANDROID_SDK_ROOT && !existsSync(join(android, 'local.properties'))) {
  console.warn('ANDROID_HOME is not set: install the Android SDK (platform 36, build-tools) and set ANDROID_HOME.');
}

const release = !process.argv.includes('--debug') && existsSync(join(android, 'keystore.properties'));
console.log(release ? 'Release build (keystore.properties found).' : 'Debug-signed build.');

run('pnpm', ['--filter', '@sb/controller', 'run', 'build'], root, env);
run('pnpm', ['exec', 'cap', 'sync', 'android'], controller, env);
run(JSON.stringify(join(android, windows ? 'gradlew.bat' : 'gradlew')), [release ? 'assembleRelease' : 'assembleDebug'], android, env);

const dir = join(android, 'app/build/outputs/apk', release ? 'release' : 'debug');
const apk = existsSync(dir) ? readdirSync(dir).find((name) => name.endsWith('.apk')) : undefined;
if (!apk) {
  console.error(`No APK found in ${dir}`);
  process.exit(1);
}
const out = join(android, 'syntax-brawl.apk');
copyFileSync(join(dir, apk), out);
console.log(`\nAPK: ${out} (${(statSync(out).size / 1048576).toFixed(1)} MB)`);
console.log('Start the server and open /app.apk on the phone, or: adb install -r the file above.');
