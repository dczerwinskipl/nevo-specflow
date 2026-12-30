// Builds the Nevo SpecFlow brand package (assets/brand/nevo-specflow-brand) from brand.json.
//
//   node tools/brand/build.mjs           verify brand.json, then write every output (PNG included)
//   node tools/brand/build.mjs --check   verify brand.json and fail if any generated text output
//                                        differs from the committed file, is missing or is stale,
//                                        or a binary's inputs changed since it was rendered
//                                        (build-manifest.json records the input hashes)
//
// Each stage registers its outputs; add a stage to `stages` below.
import { pathToFileURL } from 'node:url';
import { loadBrand, verifyBrand } from './lib/brand.mjs';
import { wordmarkPair } from './lib/logo.mjs';
import { checkOutputs, createOutputs, writeOutputs } from './lib/outputs.mjs';
import { readProduct } from './lib/product.mjs';
import { openRenderer } from './lib/render.mjs';
import { registerBook } from './stages/book.mjs';
import { registerExamples } from './stages/examples.mjs';
import { registerFonts } from './stages/fonts.mjs';
import { registerIcons } from './stages/icons.mjs';
import { registerLogos } from './stages/logos.mjs';
import { registerMarkdown } from './stages/markdown.mjs';
import { registerProductContext } from './stages/product-context.mjs';
import { registerScreenshots } from './stages/screenshots.mjs';
import { registerTokens } from './stages/tokens.mjs';

const stages = [
  registerTokens,
  registerLogos,
  registerIcons,
  registerFonts,
  registerScreenshots,
  registerProductContext,
  registerExamples,
  registerBook,
  registerMarkdown,
];

export async function createContext() {
  const brand = loadBrand();
  const product = await readProduct(brand);
  const colours = verifyBrand(brand, product);

  return { brand, product, colours, pair: wordmarkPair(brand) };
}

async function main() {
  const check = process.argv.includes('--check');
  const context = await createContext();
  const outputs = createOutputs();
  for (const register of stages) {
    register(outputs, context);
  }

  outputs.addManifest();

  if (check) {
    const problems = checkOutputs(outputs);
    if (problems.length) {
      console.error(
        `brand:check failed — run \`pnpm brand:build\` and commit the result:\n  - ${problems.join('\n  - ')}`,
      );
      process.exitCode = 1;

      return;
    }

    console.log(
      `brand:check passed (${outputs.text.size} text outputs, ${outputs.binary.size} binary present)`,
    );

    return;
  }

  const renderer = await openRenderer();
  let rendered;
  try {
    ({ rendered } = await writeOutputs(outputs, { ...context, renderer }));
  } finally {
    await renderer.close();
  }

  console.log(
    `brand:build wrote ${outputs.text.size} text outputs and rendered ${rendered} of ${outputs.binary.size} binary outputs (the rest had unchanged inputs)`,
  );
}

// Run only as a script, so the scratch previews and tests can import createContext.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
