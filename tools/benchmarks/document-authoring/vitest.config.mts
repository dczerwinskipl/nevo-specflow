import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';
export default defineConfig({
  root: fileURLToPath(new URL('../../../', import.meta.url)),
  test: {
    include: ['tools/benchmarks/document-authoring/benchmark.test.mjs'],
    testTimeout: 240000,
    fileParallelism: false,
  },
});
