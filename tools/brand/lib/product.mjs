// Reads the values the PRODUCT owns straight from product source, so brand.json never copies them:
// the mark geometry and sizes (regex over NevoMark.tsx / NevoBrandLogo.tsx), the UI theme palettes
// (themes.ts, imported with Node type stripping), the mark palette derivation (palette.ts) and the
// UI type scale, radii, mono stack and icon sizes (design-system.css). Every reader fails loudly
// when the source no longer has the expected shape.
import { readFileSync } from 'node:fs';
import { createRequire, registerHooks } from 'node:module';
import { pathToFileURL } from 'node:url';
import { fromRepo, productSources } from './paths.mjs';

const read = (relative) => readFileSync(fromRepo(relative), 'utf8');

function mustMatch(regex, text, what) {
  const match = regex.exec(text);
  if (!match) {
    throw new Error(`brand: cannot read ${what} — the product source changed shape (${regex})`);
  }

  return match;
}

function parseSizeMap(source, name, file) {
  const match = mustMatch(
    new RegExp(`export const ${name} = \\{([^}]*)\\} as const;`),
    source,
    `${name} in ${file}`,
  );

  return Object.fromEntries(
    [...match[1].matchAll(/(\w+):\s*([\d.]+)/g)].map(([, key, value]) => [key, Number(value)]),
  );
}

/** Numbers of an absolute SVG path (M/L/H/V/C/Z only) and its bounding box over all points. */
export function pathBounds(d) {
  if (/[a-z]/.test(d.replace(/e-?\d/g, ''))) {
    throw new Error('brand: mark paths must use absolute commands only');
  }

  const xs = [];
  const ys = [];
  for (const [, command, args] of d.matchAll(/([MLHVCZ])([^MLHVCZ]*)/g)) {
    const numbers = (args.match(/-?\d*\.?\d+(?:e-?\d+)?/g) ?? []).map(Number);
    if (command === 'H') {
      xs.push(...numbers);
    } else if (command === 'V') {
      ys.push(...numbers);
    } else {
      numbers.forEach((value, index) => (index % 2 === 0 ? xs : ys).push(value));
    }
  }

  return {
    minX: Math.min(...xs),
    minY: Math.min(...ys),
    maxX: Math.max(...xs),
    maxY: Math.max(...ys),
  };
}

export function readMark() {
  const source = read(productSources.mark);
  const block = mustMatch(
    /export const nevoMarkGeometry = \{([\s\S]*?)\} as const;/,
    source,
    'nevoMarkGeometry',
  )[1];
  const geometry = {};
  for (const name of ['leftBack', 'rightBack', 'ribbon']) {
    geometry[name] = mustMatch(
      new RegExp(`${name}:\\s*'([^']+)'`),
      block,
      `nevoMarkGeometry.${name}`,
    )[1];
  }

  const shadowMatch = mustMatch(
    /export const nevoMarkFoldShadowOpacity = \{ left: ([\d.]+), right: ([\d.]+) \} as const;/,
    source,
    'nevoMarkFoldShadowOpacity',
  );
  const bounds = Object.values(geometry).map(pathBounds);
  const field = {
    width: Math.max(...bounds.map((b) => b.maxX)) - Math.min(...bounds.map((b) => b.minX)),
    height: Math.max(...bounds.map((b) => b.maxY)) - Math.min(...bounds.map((b) => b.minY)),
  };
  const band = pathBounds(geometry.leftBack);
  // The band's first corner: "M44 12C… 56 24" — the arc from (44,12) to (56,24) has radius 12.
  const corner = mustMatch(
    /^M([\d.]+) ([\d.]+)C[\d.]+ [\d.]+ [\d.]+ [\d.]+ ([\d.]+) ([\d.]+)/,
    geometry.leftBack,
    'the band corner of nevoMarkGeometry.leftBack',
  );
  const bandRadius = Number(corner[3]) - Number(corner[1]);
  // Gradient vectors, by the id variable each <linearGradient> uses (leftBackGradient, …).
  const gradients = {};
  for (const name of ['leftBack', 'leftShadow', 'rightBack', 'rightShadow', 'ribbon']) {
    const match = mustMatch(
      new RegExp(
        String.raw`id=\{${name}Gradient\}\s*x1="([\d.]+)"\s*x2="([\d.]+)"\s*y1="([\d.]+)"\s*y2="([\d.]+)"`,
      ),
      source,
      `the ${name} gradient vector`,
    );
    gradients[name] = { x1: match[1], x2: match[2], y1: match[3], y2: match[4] };
  }

  return {
    geometry,
    foldShadowOpacity: { left: Number(shadowMatch[1]), right: Number(shadowMatch[2]) },
    pixelSizes: parseSizeMap(source, 'nevoMarkPixelSizes', productSources.mark),
    field,
    bandWidth: band.maxX - band.minX,
    bandRadius,
    gradients,
  };
}

export function readLogoSizes() {
  const source = read(productSources.logo);

  return {
    wordmark: parseSizeMap(source, 'nevoBrandLogoWordmarkPixelSizes', productSources.logo),
    horizontalMark: parseSizeMap(
      source,
      'nevoBrandLogoHorizontalMarkPixelSizes',
      productSources.logo,
    ),
  };
}

let hooksRegistered = false;
function registerProductResolution() {
  if (hooksRegistered) {
    return;
  }

  // palette.ts imports the design-system colour helpers by package name, which resolves to a build
  // output that may not exist. Point it at the dependency-free TypeScript source instead.
  const colourUrl = pathToFileURL(fromRepo(productSources.colour)).href;
  registerHooks({
    resolve(specifier, context, nextResolve) {
      if (specifier === '@nevo/ui/design-system/color') {
        return { url: colourUrl, shortCircuit: true };
      }

      return nextResolve(specifier, context);
    },
  });
  hooksRegistered = true;
}

export async function readThemes() {
  const module = await import(pathToFileURL(fromRepo(productSources.themes)).href);
  if (!module.themePalettes?.light || !module.themePalettes?.dark) {
    throw new Error(`brand: ${productSources.themes} no longer exports themePalettes.light/dark`);
  }

  return module.themePalettes;
}

export async function deriveProductMarkPalette(seed) {
  registerProductResolution();
  const module = await import(pathToFileURL(fromRepo(productSources.palette)).href);

  return module.deriveNevoMarkPalette(seed);
}

export async function readDefaultBrandSeed() {
  const source = read(productSources.logo);
  const block = mustMatch(
    /export const defaultNevoBrand = \{([\s\S]*?)\} as const;/,
    source,
    'defaultNevoBrand',
  )[1];
  const value = (key) =>
    mustMatch(new RegExp(`${key}: '([^']+)'`), block, `defaultNevoBrand.${key}`)[1];

  return { coreColor: value('coreColor'), secondaryColor: value('secondaryColor') };
}

const remToPx = (value) => {
  const match = /^([\d.]+)rem$/.exec(value.trim());

  return match ? Number(match[1]) * 16 : value.trim();
};

/** The UI type scale (`--text-<name>` groups), radii, icon sizes and font stacks. */
export function readDesignSystemCss() {
  const css = read(productSources.designSystemCss);
  const declarations = new Map();
  for (const [, name, value] of css.matchAll(/^\s*(--[\w-]+):\s*([^;]+);/gm)) {
    declarations.set(name, value.replace(/\s+/g, ' ').trim());
  }

  const textScale = [];
  for (const [name, value] of declarations) {
    const match = /^--text-([\w-]+?)$/.exec(name);
    if (!match || name.includes('--', 2)) {
      continue;
    }

    const id = match[1];
    textScale.push({
      id,
      size: remToPx(value),
      lineHeight: remToPx(declarations.get(`${name}--line-height`) ?? ''),
      tracking: declarations.get(`${name}--letter-spacing`) ?? '0',
      weight: Number(declarations.get(`${name}--font-weight`) ?? 400),
    });
  }

  const pick = (prefix) =>
    [...declarations]
      .filter(([name]) => name.startsWith(prefix))
      .map(([name, value]) => ({ id: name.slice(prefix.length), value: remToPx(value) }));
  const fontSans = declarations.get('--font-sans');
  const fontMono = declarations.get('--font-mono');
  const radii = pick('--radius-');
  const iconSizes = pick('--spacing-icon-');
  if (!textScale.length || !radii.length || !iconSizes.length || !fontSans || !fontMono) {
    throw new Error(`brand: ${productSources.designSystemCss} no longer has the expected tokens`);
  }

  return { textScale, radii, iconSizes, fontSans, fontMono };
}

/**
 * A workflow definition (YAML), parsed with the engine's own `yaml` package. Only the fields the
 * diagrams and the product context use are kept: steps (id, title, kind, executors, purpose,
 * archetype, produces) and their transitions, and the declared returns.
 */
export function readWorkflow(relative) {
  const { parse } = createRequire(fromRepo('packages/specflow-engine/package.json'))('yaml');
  const workflow = parse(read(relative));
  if (!Array.isArray(workflow?.steps) || !workflow.entryStep) {
    throw new Error(`brand: ${relative} is not a workflow definition with steps`);
  }

  return {
    path: relative,
    id: workflow.id,
    title: workflow.title,
    description: workflow.description,
    entryStep: workflow.entryStep,
    steps: workflow.steps.map((step) => ({
      id: step.id,
      kind: step.kind,
      title: step.title,
      executors: step.executors ?? [],
      purpose: step.purpose,
      archetype: step.archetype,
      produces: step.produces,
      transitions: (step.transitions ?? []).map((transition) => ({
        id: transition.id,
        label: transition.label,
        result: transition.result,
        on: transition.on,
        to:
          transition.to?.step ??
          (transition.to?.terminal ? `terminal:${transition.to.terminal}` : undefined),
        feedback: transition.feedback,
        continuation: transition.continuation,
        escalate: transition.escalate ?? false,
        effects: transition.effects ?? [],
      })),
    })),
    returns: (workflow.returns ?? []).map((entry) => ({ step: entry.step, label: entry.label })),
  };
}

/** Lucide icon geometry (24 × 24 outline elements) from the installed lucide-react package. */
export function readLucideIcon(dir, name) {
  const source = read(`${dir}/${name}.mjs`);
  const elements = [...source.matchAll(/\[\s*"(\w+)",\s*\{([^}]*)\}\s*\]/g)].map(
    ([, tag, body]) => ({
      tag,
      attributes: Object.fromEntries(
        [...body.matchAll(/(\w+):\s*"([^"]*)"/g)]
          .filter(([, key]) => key !== 'key')
          .map(([, key, value]) => [key, value]),
      ),
    }),
  );
  if (!elements.length) {
    throw new Error(`brand: cannot read the Lucide icon ${name} from ${dir}`);
  }

  return { name, elements };
}

/** Everything product-owned the generator needs, read once. */
export async function readProduct(brand) {
  const seed = await readDefaultBrandSeed();
  const icons = brand.iconography.examples;
  const workflows = Object.fromEntries(
    Object.entries(productSources.workflows).map(([key, file]) => [key, readWorkflow(file)]),
  );

  return {
    workflows,
    lucide: icons.names.map((name) => readLucideIcon(icons.readFrom.path, name)),
    mark: readMark(),
    logoSizes: readLogoSizes(),
    themes: await readThemes(),
    seed,
    markPalette: await deriveProductMarkPalette(seed),
    css: readDesignSystemCss(),
  };
}
