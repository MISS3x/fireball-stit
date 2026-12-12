import { defineConfig } from 'vite';
import basicSsl from '@vitejs/plugin-basic-ssl';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';

// Samostatná hra. Zatím si půjčuje node_modules z nadřazeného projektu (Foreigners Porta),
// po přesunu do vlastního repozitáře stačí `npm install` a `npm run dev`.
export default defineConfig(({ mode }) => ({
  base: './',
  cacheDir: join(process.env.LOCALAPPDATA ?? tmpdir(), 'vite-cache', 'fireball-game'),
  // --mode quest = HTTPS (self-signed) – WebXR na Questu přes Wi-Fi vyžaduje zabezpečený původ
  plugins: mode === 'quest' ? [basicSsl()] : [],
  server: { port: 5174, strictPort: true, fs: { allow: [resolve(import.meta.dirname, '..')] } },
  build: { target: 'es2022' },
}));
