import { defineConfig } from '@hey-api/openapi-ts';

/**
 * Typed Concore SDK, generated from the pruned snapshot in `openapi/concore.json`
 * (`npm run api:fetch` writes it, `npm run api:generate` runs this). Output lives under
 * `src/server/` so it can only be used on the server, and is never edited by hand.
 */
export default defineConfig({
  input: './openapi/concore.json',
  output: {
    path: './src/server/concore/generated',
  },
  plugins: [
    '@hey-api/typescript',
    '@hey-api/sdk',
    {
      name: '@hey-api/client-fetch',
      // Base URL, auth headers and timeouts, all server-side. See the file for details.
      runtimeConfigPath: './src/server/concore/runtime-config',
    },
  ],
});
