import { cloudflare } from '@cloudflare/vite-plugin';
import vinext from 'vinext';
import { defineConfig } from 'vite';
import { devAuth } from './scripts/dev-auth-plugin';

// Worker name, D1 binding and compatibility settings live in wrangler.jsonc.
export default defineConfig({
  plugins: [
    vinext(),
    devAuth(),
    cloudflare({
      viteEnvironment: { name: 'rsc', childEnvironments: ['ssr'] },
      inspectorPort: false,
    }),
  ],
});
