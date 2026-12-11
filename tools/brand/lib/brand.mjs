// Loads brand.json, resolves its colour references and verifies it against the repository:
// statuses, quoted sources (file + line + exact quote), colour derivations, UI-token equalities,
// the product's derived mark palette, contrast minimums and wordmark source files.
// Any mismatch throws: generated files are never built from an unverified brand.json.
import { existsSync, readFileSync } from 'node:fs';
import { brandJsonPath, fromPackage, fromRepo } from './paths.mjs';
import { contrastRatio, deriveColour, formatOklch, formatRatio, parseHex } from './colour.mjs';

const statuses = new Set(['existing', 'proposal', 'pending-decision', 'owner-decision']);

export function loadBrand() {
  return JSON.parse(readFileSync(brandJsonPath, 'utf8'));
}

const normalise = (text) => text.replace(/\s+/g, ' ').trim();

function verifySource(source, where, problems) {
  if (!source.path || !existsSync(fromRepo(source.path))) {
    problems.push(`${where}: source file missing: ${source.path}`);

    return;
  }

  if (!source.quote) {
    return;
  }

  const text = readFileSync(fromRepo(source.path), 'utf8');
  if (source.line) {
    const line = text.split('\n')[source.line - 1] ?? '';
    if (!normalise(line).includes(normalise(source.quote))) {
      problems.push(`${where}: ${source.path}:${source.line} does not contain "${source.quote}"`);
    }
  } else if (!normalise(text).includes(normalise(source.quote))) {
    problems.push(`${where}: ${source.path} does not contain "${source.quote}"`);
  }
}

/** Walks every object with a `status`; existing facts need sources (or a check / note / readFrom). */
function verifyFacts(node, where, problems) {
  if (Array.isArray(node)) {
    node.forEach((item, index) => verifyFacts(item, `${where}[${index}]`, problems));

    return;
  }

  if (!node || typeof node !== 'object') {
    return;
  }

  if ('status' in node) {
    if (!statuses.has(node.status)) {
      problems.push(`${where}: unknown status "${node.status}"`);
    }

    const evidence = node.sources?.length || node.readFrom || node.check || node.note;
    if (node.status === 'existing' && !evidence) {
      problems.push(`${where}: an existing fact needs sources`);
    }

    if (node.status === 'owner-decision' && !/^\d{4}-\d{2}-\d{2}$/.test(node.decided ?? '')) {
      problems.push(`${where}: an owner decision needs its date (decided: YYYY-MM-DD)`);
    }

    if (
      node.status === 'pending-decision' &&
      !node.decision &&
      !where.startsWith('brand.decisions')
    ) {
      problems.push(`${where}: a pending fact must name its decision`);
    }
  }

  for (const source of node.sources ?? []) {
    verifySource(source, where, problems);
  }

  if (node.check?.absent) {
    const text = readFileSync(fromRepo(node.check.path), 'utf8');
    if (text.includes(node.check.absent)) {
      problems.push(`${where}: ${node.check.path} contains "${node.check.absent}"`);
    }
  }

  for (const [key, value] of Object.entries(node)) {
    if (key !== 'sources') {
      verifyFacts(value, `${where}.${key}`, problems);
    }
  }
}

/** All colours by id (brand, product, communication), with `ref`s resolved to a hex. */
export function colourIndex(brand) {
  const entries = [
    ...brand.colour.brand.colours.map((colour) => ({ ...colour, layer: 'brand' })),
    ...brand.colour.product.colours.map((colour) => ({ ...colour, layer: 'product' })),
    ...brand.colour.communication.colours.map((colour) => ({ ...colour, layer: 'communication' })),
  ];
  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  const hexOf = (id, seen = new Set()) => {
    const entry = byId.get(id);
    if (!entry) {
      throw new Error(`brand: unknown colour id "${id}"`);
    }

    if (entry.hex) {
      return entry.hex;
    }

    if (seen.has(id)) {
      throw new Error(`brand: colour reference cycle at "${id}"`);
    }

    seen.add(id);

    return hexOf(entry.ref, seen);
  };

  return {
    entries: entries.map((entry) => ({
      ...entry,
      hex: hexOf(entry.id),
      oklch: formatOklch(hexOf(entry.id)),
    })),
    hex: (id) => hexOf(id),
    get: (id) => byId.get(id),
  };
}

export function contrastPairs(brand, colours) {
  return brand.colour.communication.contrastPairs.map((pair) => {
    const ratio = contrastRatio(colours.hex(pair.fg), colours.hex(pair.bg));

    return { ...pair, ratio, ratioText: formatRatio(ratio), passes: ratio >= pair.min };
  });
}

/** Series colour contrast against every ground (informational: the series rule handles < 3:1). */
export function seriesContrast(brand, colours) {
  const grounds = brand.colour.communication.colours.filter((colour) => colour.group === 'ground');

  return brand.colour.communication.series.order.map((id) => ({
    id,
    grounds: grounds.map((ground) => {
      const ratio = contrastRatio(colours.hex(id), colours.hex(ground.id));

      return { ground: ground.id, ratio, ratioText: formatRatio(ratio), belowThree: ratio < 3 };
    }),
  }));
}

export function verifyBrand(brand, product) {
  const problems = [];
  verifyFacts(brand, 'brand', problems);
  const colours = colourIndex(brand);

  for (const entry of colours.entries) {
    parseHex(entry.hex);
    if (entry.derivation) {
      const derived = deriveColour(entry.derivation, colours.hex);
      if (derived !== entry.hex) {
        problems.push(
          `colour ${entry.id}: derivation gives ${derived}, brand.json says ${entry.hex}`,
        );
      }
    }

    if (entry.equalsUiToken) {
      const { theme, role } = entry.equalsUiToken;
      const token = product.themes[theme]?.[role];
      if (token?.toLowerCase() !== entry.hex) {
        problems.push(
          `colour ${entry.id}: UI token ${theme}.${role} is ${token}, brand.json says ${entry.hex}`,
        );
      }
    }

    if (entry.markRole && product.markPalette[entry.markRole] !== entry.hex) {
      problems.push(
        `colour ${entry.id}: the product derives ${entry.markRole} = ${product.markPalette[entry.markRole]}, brand.json says ${entry.hex}`,
      );
    }
  }

  for (const pair of contrastPairs(brand, colours)) {
    if (!pair.passes) {
      problems.push(`contrast ${pair.fg} on ${pair.bg}: ${pair.ratioText} is below ${pair.min}:1`);
    }
  }

  const { wordmark } = brand.logo;
  for (const candidate of [...wordmark.candidates, ...wordmark.productWord.candidates]) {
    if (!existsSync(fromPackage(`${wordmark.sourceDir}/${candidate.file}`))) {
      problems.push(`wordmark ${candidate.id}: ${wordmark.sourceDir}/${candidate.file} is missing`);
    }
  }

  if (!wordmark.candidates.some((candidate) => candidate.id === wordmark.selected)) {
    problems.push(`logo.wordmark.selected "${wordmark.selected}" is not a candidate`);
  }

  if (
    !wordmark.productWord.candidates.some(
      (candidate) => candidate.id === wordmark.productWord.selected,
    )
  ) {
    problems.push(
      `logo.wordmark.productWord.selected "${wordmark.productWord.selected}" is not a candidate`,
    );
  }

  const decisionIds = new Set(brand.decisions.map((decision) => decision.id));
  JSON.stringify(brand, (key, value) => {
    if (key === 'decision' && typeof value === 'string' && !decisionIds.has(value)) {
      problems.push(`unknown decision "${value}"`);
    }

    return value;
  });

  if (problems.length) {
    throw new Error(`brand.json does not verify:\n  - ${problems.join('\n  - ')}`);
  }

  return colours;
}

/** Resolves {colour:id} in brand.json prose to "Name (#hex)", so text never repeats a hex value. */
export const fillColours = (text, colours) =>
  text.replace(/\{colour:([\w-]+)\}/g, (_, id) => `${colours.get(id).name} (${colours.hex(id)})`);
