import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { Plugin } from 'vite';

export function offlineAssets(): Plugin {
  return {
    name: 'iron-offline-assets',
    apply: 'build',
    enforce: 'post',
    applyToEnvironment(environment) { return environment.name === 'client'; },
    generateBundle(_, bundle) {
      const assets = Object.keys(bundle)
        .filter(path => /\.(?:js|css|woff2?|png|svg)$/.test(path))
        .map(path => '/' + path);
      if (!assets.some(path => path.endsWith('.js'))) {
        this.error('Il bundle client per la modalità offline è vuoto.');
      }
      const publicFiles = ['/manifest.webmanifest', '/favicon.svg', '/icon-192.png', '/icon-512.png', '/doublen-logo.svg'];
      const worker = readFileSync(new URL('./offline-service-worker.js', import.meta.url), 'utf8');
      this.emitFile({
        type: 'asset',
        fileName: 'sw.js',
        source: `const CACHE = 'iron-house-public-${randomUUID()}';\nconst ASSETS = ${JSON.stringify([...assets, ...publicFiles])};\n${worker}`,
      });
    },
  };
}
