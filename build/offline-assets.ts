import { createHash, randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Plugin } from 'vite';

export function offlineAssets(): Plugin {
  return {
    name: 'iron-offline-assets',
    apply: 'build',
    enforce: 'post',
    applyToEnvironment(environment) { return environment.name === 'client'; },
    writeBundle: {
      order: 'post',
      sequential: true,
      handler({dir}, bundle) {
        if (!dir) this.error('La build client richiede una directory di destinazione.');
        const files = Object.keys(bundle).filter(path => /\.(?:js|css|woff2?|png|svg)$/.test(path));
        if (!files.some(path => path.endsWith('.js'))) {
          this.error('Il bundle client per la modalità offline è vuoto.');
        }
        const publicFiles = ['/manifest.webmanifest', '/favicon.svg', '/icon-192.png', '/icon-512.png', '/doublen-logo.svg'];
        const digests: Record<string, string> = {};
        // Hash the files on disk after Vite's output hooks have run.
        for (const file of files) {
          digests['/' + file] = createHash('sha256').update(readFileSync(join(dir, file))).digest('hex');
        }
        const worker = readFileSync(new URL('./offline-service-worker.js', import.meta.url), 'utf8');
        const assets = [...Object.keys(digests), ...publicFiles];
        const config = [
          `const CACHE = 'iron-house-public-${randomUUID()}';`,
          `const ASSETS = ${JSON.stringify(assets)};`,
          `const ASSET_DIGESTS = ${JSON.stringify(digests)};`,
        ];
        writeFileSync(join(dir, 'sw.js'), [...config, worker].join('\n'));
      },
    },
  };
}
