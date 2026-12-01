import { execSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';

const pkg = JSON.parse(readFileSync('./package.json', 'utf8')) as { version: string };

function commit(): string {
  // Cloudflare Pages передаёт хеш коммита в CF_PAGES_COMMIT_SHA.
  const cf = process.env.CF_PAGES_COMMIT_SHA;
  if (cf) return cf.slice(0, 7);
  try {
    return execSync('git rev-parse --short HEAD').toString().trim();
  } catch {
    return 'dev';
  }
}

/** Генерирует sw.js со списком всех файлов сборки, чтобы сайт работал офлайн после первого визита. */
function serviceWorker(version: string): Plugin {
  return {
    name: 'offline-sw',
    apply: 'build',
    generateBundle(_, bundle) {
      const files = new Set<string>(['/', '/index.html']);
      for (const name of Object.keys(bundle)) {
        // Шрифты: только woff2 латиницы и кириллицы, остальные варианты браузер не запросит.
        if (/\.woff$/.test(name) || /-(greek|vietnamese|math|symbols)[-.]/.test(name)) continue;
        if (name !== 'sw.js') files.add('/' + name);
      }
      for (const name of readdirSync('public')) if (!name.startsWith('_')) files.add('/' + name);
      const source = readFileSync('src/sw.js', 'utf8').replace('__FILES__', JSON.stringify([...files])).replace('__VERSION__', version);
      this.emitFile({ type: 'asset', fileName: 'sw.js', source });
    },
  };
}

const COMMIT = commit();

export default defineConfig({
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
    __COMMIT__: JSON.stringify(COMMIT),
  },
  oxc: { jsx: { runtime: 'automatic', importSource: 'preact' } },
  plugins: [serviceWorker(`${pkg.version}-${COMMIT}-${Date.now()}`)],
  build: { target: 'es2022', chunkSizeWarningLimit: 900 },
  test: { include: ['tests/**/*.test.ts'] },
} as Parameters<typeof defineConfig>[0]);
