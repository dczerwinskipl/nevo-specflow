import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
const require = createRequire(
  new URL('../../../packages/specflow-engine/package.json', import.meta.url),
);
export default {
  root: fileURLToPath(new URL('../../../', import.meta.url)),
  resolve: {
    alias: {
      vitest: require.resolve('vitest/package.json').replace(/package\.json$/, 'dist/index.js'),
    },
  },
  test: {
    include: ['tools/benchmarks/document-authoring/benchmark.test.mjs'],
    testTimeout: 240000,
    fileParallelism: false,
  },
};
