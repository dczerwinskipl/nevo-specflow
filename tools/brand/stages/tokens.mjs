// tokens/brand.css and tokens/brand.json: the brand, product and communication colour layers,
// the gradients, the communication type scale and the family. UI tokens are not exported here:
// they stay owned by @nevo/ui (packages/nevo-ui/src/design-system/themes.ts).
import { formatOklch } from '../lib/colour.mjs';
import { GENERATED_HEADER } from '../lib/outputs.mjs';

export function gradientCss(brand, colours, id, direction = 'to top left') {
  const gradient = brand.colour.brand.gradients.find((candidate) => candidate.id === id);
  const stops = gradient.stops
    .map((stop) => `${colours.hex(stop.colour)} ${Math.round(stop.offset * 100000) / 1000}%`)
    .join(', ');

  return `linear-gradient(${direction}, ${stops})`;
}

/** The token model shared by tokens/brand.json, tokens/brand.css and the markdown renderers. */
export function tokenModel({ brand, colours, product }) {
  const { lockupWord } = brand.colour.communication;
  const layer = (name) =>
    colours.entries
      .filter((entry) => entry.layer === name && entry.id !== lockupWord.colour)
      .map((entry) => ({
        // A pending-decision colour is exported as a named candidate, never as a plain token.
        id: entry.status === 'pending-decision' ? `${entry.id}-candidate` : entry.id,
        name: entry.name,
        hex: entry.hex,
        oklch: entry.oklch,
        status: entry.status,
        ...(entry.decision ? { decision: entry.decision } : {}),
        ...(entry.ref ? { ref: entry.ref } : {}),
        ...(entry.group ? { group: entry.group, theme: entry.theme } : {}),
      }));
  const states = Object.fromEntries(
    ['light', 'dark'].map((theme) => [
      theme,
      Object.fromEntries(
        brand.colour.communication.states.roles.map((role) => {
          const hex = product.themes[theme][role];

          return [role.replace('status-', ''), { hex, oklch: formatOklch(hex) }];
        }),
      ),
    ]),
  );

  const used = colours.get(lockupWord.colour);

  return {
    brand: layer('brand'),
    product: layer('product'),
    communication: layer('communication'),
    // The light-ground lockup word colour communication uses (owner decision B), as one token.
    lockupWord: {
      id: lockupWord.id,
      name: used.name,
      hex: colours.hex(lockupWord.colour),
      oklch: formatOklch(colours.hex(lockupWord.colour)),
      status: lockupWord.status,
      note: lockupWord.tokenNote,
    },
    states,
    series: brand.colour.communication.series.order,
    gradients: {
      ribbon: gradientCss(brand, colours, 'ribbon', 'to top left'),
      band: gradientCss(brand, colours, 'band', 'to bottom'),
    },
    typography: {
      family: brand.typography.family.name,
      fallback: product.css.fontSans,
      communicationScale: brand.typography.communicationScale.styles,
    },
  };
}

export function registerTokens(outputs, context) {
  const model = tokenModel(context);
  outputs.own('tokens');
  outputs.addText(
    'tokens/brand.json',
    `${JSON.stringify({ $comment: GENERATED_HEADER, ...model }, null, 2)}\n`,
  );

  const lines = [
    `/* ${GENERATED_HEADER}. Brand, product and communication layers; not UI tokens. */`,
    ':root {',
  ];
  const colourLines = (entries, prefix) =>
    entries.forEach((entry) =>
      lines.push(
        `  --${prefix}-${entry.id}: ${entry.hex}; /* ${entry.oklch}${entry.decision ? `; ${context.brand.colour.communication.lockupWord.alternativeNote}` : ''} */`,
      ),
    );
  lines.push('  /* Brand colours */');
  colourLines(model.brand, 'nevo-brand');
  lines.push('  /* Product colours (Nevo SpecFlow) */');
  colourLines(model.product, 'nevo-product');
  lines.push('  /* Communication palette (proposal) */');
  colourLines(model.communication, 'nevo-comm');
  lines.push(
    `  --nevo-comm-${model.lockupWord.id}: ${model.lockupWord.hex}; /* ${model.lockupWord.oklch}; ${model.lockupWord.note} */`,
  );
  for (const theme of ['light', 'dark']) {
    for (const [state, value] of Object.entries(model.states[theme])) {
      lines.push(`  --nevo-comm-state-${state}-${theme}: ${value.hex};`);
    }
  }

  model.series.forEach((id, index) =>
    lines.push(`  --nevo-comm-series-${index + 1}: var(--nevo-brand-${id});`),
  );
  lines.push(`  --nevo-gradient-ribbon: ${model.gradients.ribbon};`);
  lines.push(`  --nevo-gradient-band: ${model.gradients.band};`);
  lines.push(
    `  --nevo-font-family: ${model.typography.family}, ${model.typography.fallback.replace(/^Inter,\s*/, '')};`,
  );
  for (const style of model.typography.communicationScale) {
    lines.push(
      `  --nevo-comm-text-${style.id}: ${style.weight} ${style.size}px/${style.lineHeight}px var(--nevo-font-family);`,
    );
    lines.push(`  --nevo-comm-text-${style.id}-tracking: ${style.tracking};`);
  }

  lines.push('}');
  outputs.addText('tokens/brand.css', lines.join('\n'));
}
