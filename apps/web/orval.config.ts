import { defineConfig } from 'orval';

// Orval requires its configuration as the default export.
export default defineConfig({
  messenger: {
    input: './src/shared/api/openapi.json',
    output: {
      mode: 'tags-split',
      target: './src/shared/api/generated/client.ts',
      schemas: './src/shared/api/generated/model',
      client: 'react-query',
      httpClient: 'fetch',
      clean: true,
      override: {
        mutator: { path: './src/shared/api/fetcher.ts', name: 'apiFetch' },
        fetch: { includeHttpResponseReturnType: false },
      },
    },
  },
});
