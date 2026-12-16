import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..');

const toolchainDir = path.join(repoRoot, '.toolchain');
const rustupHome = path.join(toolchainDir, 'rustup');
const cargoHome = path.join(toolchainDir, 'cargo');
const cargoBin = path.join(cargoHome, 'bin');
const cacheDir = path.join(toolchainDir, 'cache');

const env = { ...process.env };

if (fs.existsSync(cargoBin)) {
  fs.mkdirSync(cacheDir, { recursive: true });
  env.RUSTUP_HOME = rustupHome;
  env.CARGO_HOME = cargoHome;
  env.XDG_CACHE_HOME = cacheDir;
  env.CARGO_HTTP_MULTIPLEXING = 'false';
  const pathSep = process.platform === 'win32' ? ';' : ':';
  env.PATH = `${cargoBin}${pathSep}${env.PATH ?? ''}`;
}

if (process.platform === 'linux') {
  env.NO_STRIP = 'true';
}

const [, , mode, ...extraArgs] = process.argv;

function runOrExit(cmd, args, cwd = repoRoot) {
  const result = spawnSync(cmd, args, {
    cwd,
    env,
    stdio: 'inherit',
  });
  if (result.error) {
    console.error(`Failed to launch "${cmd}":`, result.error.message);
    process.exit(1);
  }
  process.exit(result.status ?? 1);
}

const cargoExe = process.platform === 'win32' ? 'cargo.exe' : 'cargo';
const tauriBinName = process.platform === 'win32' ? 'tauri.cmd' : 'tauri';
const tauriBin = path.join(repoRoot, 'node_modules', '.bin', tauriBinName);

switch (mode) {
  case 'test':
    runOrExit(cargoExe, ['test', '--manifest-path', 'src-tauri/Cargo.toml', ...extraArgs]);
    break;
  case 'dev':
    runOrExit(tauriBin, ['dev', ...extraArgs]);
    break;
  case 'build': {
    const buildArgs =
      process.platform === 'linux'
        ? ['build', '--bundles', 'appimage', ...extraArgs]
        : ['build', ...extraArgs];
    runOrExit(tauriBin, buildArgs);
    break;
  }
  default:
    console.error(`Unknown mode "${mode ?? ''}". Expected: test | dev | build`);
    process.exit(1);
}
