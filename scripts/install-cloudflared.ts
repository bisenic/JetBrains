// pnpm tunnel:install [--force]
// Downloads cloudflared (Cloudflare's tunnel client) into tools/, where the server looks for it first
// (apps/server/src/publicLink.ts). With it the QR on the big screen is a public HTTPS link that works from any
// network: venue Wi-Fi that isolates devices, another Wi-Fi, mobile data. Needs internet once.
// Source: the official release on github.com/cloudflare/cloudflared. macOS alternative: `brew install cloudflared`.
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const RELEASE = 'https://github.com/cloudflare/cloudflared/releases/latest/download';
/** Release file per `platform-arch`. Windows on ARM runs the x64 build. */
const ASSETS: Record<string, string> = {
  'win32-x64': 'cloudflared-windows-amd64.exe',
  'win32-arm64': 'cloudflared-windows-amd64.exe',
  'linux-x64': 'cloudflared-linux-amd64',
  'linux-arm64': 'cloudflared-linux-arm64',
  'darwin-x64': 'cloudflared-darwin-amd64.tgz',
  'darwin-arm64': 'cloudflared-darwin-arm64.tgz',
};

const root = fileURLToPath(new URL('..', import.meta.url));
const tools = join(root, 'tools');
// Keep in step with `localCloudflared()` in apps/server/src/publicLink.ts.
const target = join(tools, process.platform === 'win32' ? 'cloudflared.exe' : 'cloudflared');

function version(): string | undefined {
  const run = spawnSync(target, ['--version'], { encoding: 'utf8' });
  return run.status === 0 ? run.stdout.trim().split('\n')[0] : undefined;
}

async function main(): Promise<void> {
  if (existsSync(target) && !process.argv.includes('--force')) {
    console.log(`cloudflared is already installed: ${version() ?? target}  (use --force to download it again)`);
    return;
  }
  const asset = ASSETS[`${process.platform}-${process.arch}`];
  if (!asset) throw new Error(`No cloudflared build for ${process.platform}-${process.arch}. Install it yourself and put it on the PATH.`);

  console.log(`Downloading ${RELEASE}/${asset} ...`);
  const response = await fetch(`${RELEASE}/${asset}`, { redirect: 'follow' });
  if (!response.ok) throw new Error(`Download failed: HTTP ${response.status}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length < 5_000_000) throw new Error(`Download looks wrong: only ${bytes.length} bytes.`);

  mkdirSync(tools, { recursive: true });
  const partial = `${target}.download`;
  if (asset.endsWith('.tgz')) {
    const archive = join(tools, asset);
    writeFileSync(archive, bytes);
    const untar = spawnSync('tar', ['-xzf', archive, '-C', tools], { stdio: 'inherit' });
    rmSync(archive, { force: true });
    if (untar.status !== 0) throw new Error('Could not unpack the archive (tar failed).');
  } else {
    // Write next to the target, then rename: a broken download never replaces a working program.
    writeFileSync(partial, bytes);
    rmSync(target, { force: true });
    renameSync(partial, target);
  }
  if (process.platform !== 'win32') chmodSync(target, 0o755);

  const installed = version();
  if (!installed) throw new Error(`Downloaded ${target}, but it does not run.`);
  console.log(`Installed ${installed}\n  ${target}\nThe game now opens a public join link by itself on every start.`);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
