import { defineConfig, type Plugin } from 'vite';
import basicSsl from '@vitejs/plugin-basic-ssl';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

/**
 * Verze hry: major.minor z package.json + číslo buildu z GitHub Actions (každé vydání +1).
 * Lokálně „dev“. Hra ji ukazuje (úvod, lišta, menu) a podle version.json pozná, že vyšla nová.
 */
const pkg = JSON.parse(readFileSync(resolve(import.meta.dirname, 'package.json'), 'utf8')) as { version: string };
const git = (cmd: string) => { try { return execSync(cmd, { cwd: import.meta.dirname }).toString().trim(); } catch { return ''; } };
const run = process.env.GITHUB_RUN_NUMBER;
const BUILD = {
  version: `v${pkg.version.split('.').slice(0, 2).join('.')}.${run ?? 'dev'}`,
  sha: (process.env.GITHUB_SHA ?? git('git rev-parse HEAD')).slice(0, 7) || 'dev',
  date: new Date().toISOString(),
};

/** Do buildu přidá version.json (bez cache se z něj čte, jestli je na webu novější verze). */
function versionFile(): Plugin {
  return {
    name: 'fireball-version',
    apply: 'build',
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify(BUILD) });
    },
  };
}

// Samostatná hra. Zatím si půjčuje node_modules z nadřazeného projektu (Foreigners Porta),
// po přesunu do vlastního repozitáře stačí `npm install` a `npm run dev`.
export default defineConfig(({ mode }) => ({
  base: './',
  cacheDir: join(process.env.LOCALAPPDATA ?? tmpdir(), 'vite-cache', 'fireball-game'),
  // --mode quest = HTTPS (self-signed) – WebXR na Questu přes Wi-Fi vyžaduje zabezpečený původ
  plugins: [...(mode === 'quest' ? [basicSsl()] : []), versionFile()],
  define: { __BUILD__: JSON.stringify(BUILD) },
  server: { port: 5174, strictPort: true, fs: { allow: [resolve(import.meta.dirname, '..')] } },
  build: { target: 'es2022' },
}));
