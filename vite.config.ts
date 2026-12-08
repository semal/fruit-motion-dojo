import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { defineConfig, type Plugin } from 'vite';

/**
 * 构建后自动扫描 dist/ 中的核心应用壳资源（HTML/JS/CSS/Worker/Manifest/Icons），
 * 注入到 dist/sw.js 的 PRECACHE_URLS 与内容哈希版本号中，保证 PWA 首次访问即完成全量离线缓存。
 * 注意：不主动将 public/models/ 中的大体积 WASM/模型塞入安装期 precache，
 * 而是交由 modelLoader.ts 的持久化 Cache Storage 按需缓存，避免阻塞 SW 安装。
 */
function pwaSwPrecachePlugin(): Plugin {
  let outDir = 'dist';

  return {
    name: 'fruit-dojo-pwa-sw-precache',
    apply: 'build',
    configResolved(resolved) {
      outDir = path.resolve(resolved.root, resolved.build.outDir);
    },
    closeBundle() {
      const swPath = path.join(outDir, 'sw.js');
      if (!fs.existsSync(swPath)) return;

      const precacheUrls = new Set<string>(['./', './index.html']);
      const hash = crypto.createHash('sha256');

      const walk = (dir: string, relBase: string) => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const fullPath = path.join(dir, entry.name);
          const relPath = relBase ? `${relBase}/${entry.name}` : entry.name;
          if (entry.isDirectory()) {
            // 跳过大体积可选自托管模型目录，避免 SW 安装期拉取 40MB+
            if (relPath === 'models' || relPath.startsWith('models/')) continue;
            walk(fullPath, relPath);
          } else {
            if (relPath === 'sw.js' || relPath.endsWith('.map')) continue;
            precacheUrls.add(`./${relPath}`);
            hash.update(relPath);
            hash.update(fs.readFileSync(fullPath));
          }
        }
      };

      walk(outDir, '');

      const version = hash.digest('hex').slice(0, 12);
      const urlsList = Array.from(precacheUrls).sort();
      let swSource = fs.readFileSync(swPath, 'utf8');
      swSource = swSource.replaceAll('__SW_CACHE_VERSION__', version);
      swSource = swSource.replace(
        /\/\*__SW_PRECACHE_URLS__\*\/[\s\S]*?\];/,
        `${JSON.stringify(urlsList, null, 2)};`,
      );
      fs.writeFileSync(swPath, swSource, 'utf8');
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [pwaSwPrecachePlugin()],
  server: {
    host: true,
    port: 5173,
  },
  build: {
    target: 'es2022',
    sourcemap: false,
  },
  worker: {
    format: 'es',
  },
});
