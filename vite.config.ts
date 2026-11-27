import { offlineAssets } from './build/offline-assets';
import vinext from 'vinext';
import { defineConfig } from 'vite';
import { cloudflare } from '@cloudflare/vite-plugin';

export default defineConfig({
  plugins: [
    vinext(),
    offlineAssets(),
    cloudflare({ configPath: './wrangler.json', viteEnvironment: { name: 'rsc', childEnvironments: ['ssr'] }, inspectorPort: false }),
  ],
});
