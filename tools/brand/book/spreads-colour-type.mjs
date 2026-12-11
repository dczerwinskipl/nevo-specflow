// Book spreads: brand palette, product colour decision, UI tokens (reference), communication
// palette, accessibility pairs, typography, iconography and geometry.
import { lockup, lucideIcon } from '../artwork/common.mjs';
import { contrastPairs, fillColours, seriesContrast } from '../lib/brand.mjs';
import { contrastRatio, formatOklch } from '../lib/colour.mjs';
import { bandsAndRibbon, svg } from '../lib/motif.mjs';
import { gradientCss } from '../stages/tokens.mjs';
import { h, ratio, rule, rules, status, swatch, titleBlock } from './components.mjs';

export function brandPaletteSpread({ context, lead }) {
  const { brand, colours } = context;
  const { colour } = brand;
  const chips = colour.brand.colours
    .map(
      (entry) =>
        `<div class="stack">${swatch(colours, entry.id, { size: 'md', note: entry.role })}${status(entry)}</div>`,
    )
    .join('');
  const gradients = colour.brand.gradients
    .map(
      (gradient) =>
        `<div class="grow"><div style="height:40px;border-radius:12px;background:${gradientCss(brand, colours, gradient.id, gradient.id === 'band' ? 'to right' : 'to left')}"></div><p class="small" style="margin-top:8px;font-weight:600">${h(gradient.name)} gradient</p><p class="small dim">${h(gradient.direction)}</p>${status(gradient)}</div>`,
    )
    .join('');

  return `<div class="side" style="width:300px">${titleBlock('Brand palette', lead('brand-palette'))}
<p class="small" style="margin-top:16px">${h(colour.brand.summary)}</p>
<div class="end"><p class="small">${h(colour.brand.markPalette.fact)}</p>${status(colour.brand.markPalette)}</div></div>
<div class="main"><div class="grid" style="grid-template-columns:repeat(5,1fr);gap:18px 16px">${chips}</div>
<div class="row" style="margin-top:20px">${gradients}</div></div>`;
}

export function productColourSpread({ context, lead }) {
  const { brand, colours } = context;
  const { product } = brand.colour;
  const decision = brand.decisions.find((entry) => entry.id === 'specflow-on-light');
  const primary = product.colours[0];
  const candidates = decision.options.map((id) => product.colours.find((entry) => entry.id === id));
  const column = (entry, title, extra) => {
    const hex = colours.hex(entry.id ?? entry);
    const variant = {
      id: `book-pc-${entry.id}`,
      mark: 'brand',
      brandWord: 'ink',
      productWord: entry.id,
    };
    const art = (markHeight) =>
      lockup(
        {
          ...context,
          brand: {
            ...brand,
            logo: { ...brand.logo, variants: [...brand.logo.variants, { ...variant, title }] },
          },
        },
        {
          variant: variant.id,
          markHeight,
          prefix: `book-pc-${entry.id}-${markHeight}`,
        },
      );

    return `<div class="grow card line" style="display:flex;flex-direction:column;gap:14px"><div><p class="body" style="font-weight:600">${h(title)}</p><p class="mono dim">${hex} · ${h(formatOklch(hex))}</p></div>
<div>${art(42)}<p class="small dim" style="margin-top:6px">Wordmark 16 px</p></div><div>${art(62)}<p class="small dim" style="margin-top:6px">Wordmark 24 px</p></div>
<table class="data"><tr><td>On ${h(colours.get('paper').name)}</td><td>${ratio(contrastRatio(hex, colours.hex('paper')))}</td></tr><tr><td>On ${h(colours.get('mist').name)}</td><td>${ratio(contrastRatio(hex, colours.hex('mist')))}</td></tr></table>${extra}</div>`;
  };

  return `<div class="side">${titleBlock('Decision: product colour', lead('product-colour'))}
${swatch(colours, primary.id, { size: 'md', note: primary.role })}${status(primary)}
<div class="end">${rules(product.rules.map((entry) => rule(entry.rule, entry)))}</div></div>
<div class="main"><h3>Open decision: ${h(decision.title)}</h3><p class="big">${h(decision.question)}</p>${status(decision)}
<div class="row" style="margin-top:20px;align-items:stretch">${column(primary, `${primary.name} (today)`, '')}${candidates
    .map((entry) =>
      column(
        entry,
        entry.name,
        `${status(entry, { source: false })}${entry.recommended ? `<p class="small" style="font-weight:600">Recommended</p>` : ''}`,
      ),
    )
    .join('')}</div>
<p class="small" style="margin-top:16px"><b>Recommendation.</b> ${h(fillColours(decision.recommendation, colours))}</p><p class="small dim" style="margin-top:6px">${h(decision.apply)}</p>
<p class="small dim" style="margin-top:6px">${h(brand.colour.communication.logoContrastNote.rule)}</p></div>`;
}

export function uiTokensSpread({ context, lead }) {
  const { brand, product } = context;
  const { ui } = brand.colour;
  const cell = (hex) =>
    `<span class="dot" style="background:${hex}"></span><span class="mono">${hex}</span>`;
  const rows = ui.show
    .map(
      (role) =>
        `<tr><td class="mono">${h(role)}</td><td>${cell(product.themes.light[role])}</td><td>${cell(product.themes.dark[role])}</td></tr>`,
    )
    .join('');

  return `<div class="side">${titleBlock(ui.title, lead('ui-tokens'))}<p class="small" style="margin-top:16px">${h(ui.summary)}</p>${status(ui)}
<div class="end">${rules(ui.rules.map((entry) => rule(entry.rule, entry)))}</div></div>
<div class="main"><table class="data"><tr><th>UI role</th><th>Light theme</th><th>Dark theme</th></tr>${rows}</table>
<p class="small dim" style="margin-top:12px">Values read from ${h(ui.readFrom.path)} (${h(ui.readFrom.export)}) at build time.</p></div>`;
}

export function communicationSpread({ context, lead }) {
  const { brand, colours, product } = context;
  const { communication } = brand.colour;
  const groups = ['ground', 'text', 'line', 'highlight'];
  const groupHtml = groups
    .map((group) => {
      const items = communication.colours.filter((entry) => entry.group === group);

      return `<h3>${h(group.charAt(0).toUpperCase() + group.slice(1))}s</h3><div class="grid" style="grid-template-columns:repeat(5,1fr);gap:14px">${items
        .map((entry) => swatch(colours, entry.id, { size: 'sm', note: `${entry.theme}` }))
        .join('')}</div>`;
    })
    .join('');
  const roles = Object.keys(communication.themes.roles)
    .map(
      (role) =>
        `<tr><td class="mono">${h(role)}</td><td class="dim">${h(communication.themes.roles[role])}</td><td><span class="dot" style="background:${colours.hex(communication.themes.light[role])}"></span>${h(colours.get(communication.themes.light[role]).name)}</td><td><span class="dot" style="background:${colours.hex(communication.themes.dark[role])}"></span>${h(colours.get(communication.themes.dark[role]).name)}</td></tr>`,
    )
    .join('');
  const series = communication.series.order
    .map(
      (id, index) =>
        `<div class="grow"><div style="height:28px;border-radius:8px;background:${colours.hex(id)}"></div><p class="small" style="margin-top:6px">${index + 1} · ${h(colours.get(id).name)}</p></div>`,
    )
    .join('');
  const states = communication.states.roles
    .map(
      (role) =>
        `<span class="small" style="margin-right:16px"><span class="dot" style="background:${product.themes.light[role]}"></span>${h(role.replace('status-', ''))}</span>`,
    )
    .join('');

  return [
    `<div class="side" style="width:330px">${titleBlock(communication.title, communication.summary)}${status(communication)}
<div class="end">${rules(communication.rules.map((entry) => rule(entry.rule, entry)))}</div></div>
<div class="main">${groupHtml}</div>`,
    `<div class="side" style="width:330px">${titleBlock('Theme roles, series and states', lead('communication-roles'))}
<div class="end">${rules([rule(communication.themes.rule, communication.themes)])}</div></div>
<div class="main"><h3>Theme roles</h3><table class="data"><tr><th>Role</th><th>Meaning</th><th>Light</th><th>Dark</th></tr>${roles}</table>
<div class="row" style="gap:40px"><div class="grow"><h3>Series, fixed order</h3><div class="row" style="gap:8px">${series}</div><p class="small dim" style="margin-top:8px">${h(communication.series.rule)}</p></div>
<div class="grow"><h3>States (product status colours)</h3><div>${states}</div><p class="small dim" style="margin-top:8px">${h(communication.states.rule)}</p></div></div></div>`,
  ];
}

export function accessibilitySpread({ context, lead }) {
  const { brand, colours } = context;
  const pairs = contrastPairs(brand, colours);
  const name = (id) => colours.get(id).name;
  const half = Math.ceil(pairs.length / 2);
  const table = (list) =>
    `<table class="data"><tr><th>Sample</th><th>Pair</th><th>Use</th><th>Ratio</th></tr>${list
      .map(
        (pair) =>
          `<tr><td><span style="display:inline-block;padding:2px 10px;border-radius:6px;background:${colours.hex(pair.bg)};color:${colours.hex(pair.fg)};font-weight:600;outline:1px solid var(--line);outline-offset:-1px">Aa</span></td><td>${h(name(pair.fg))} on ${h(name(pair.bg))}</td><td class="dim">${h(pair.use)} ≥ ${pair.min}</td><td>${h(pair.ratioText)}</td></tr>`,
      )
      .join('')}</table>`;
  const grounds = brand.colour.communication.colours.filter((entry) => entry.group === 'ground');
  const seriesTable = `<table class="data"><tr><th>Series</th>${grounds.map((ground) => `<th>${h(ground.name)}</th>`).join('')}</tr>${seriesContrast(
    brand,
    colours,
  )
    .map(
      (row) =>
        `<tr><td>${h(name(row.id))}</td>${row.grounds.map((ground) => `<td${ground.belowThree ? ' class="dim"' : ''}>${h(ground.ratioText)}</td>`).join('')}</tr>`,
    )
    .join('')}</table>`;

  return `<div class="side" style="width:320px">${titleBlock('Accessibility', lead('accessibility'))}
<h3>Series against grounds</h3>${seriesTable}<p class="small dim" style="margin-top:8px">Greyed: below 3:1. ${h(brand.colour.communication.series.rule.split('. ').at(-1))}</p></div>
<div class="main"><div class="row" style="gap:32px"><div class="grow">${table(pairs.slice(0, half))}</div><div class="grow">${table(pairs.slice(half))}</div></div>
<p class="small dim" style="margin-top:12px">Every pair is verified by the build (WCAG 2); a pair below its minimum fails it.</p></div>`;
}

export function typographySpread({ context, lead }) {
  const { brand } = context;
  const { typography } = brand;
  const weights = [400, 500, 600, 700]
    .map(
      (weight) =>
        `<div class="row" style="align-items:baseline;gap:16px;padding:6px 0;border-top:1px solid var(--line)"><span class="label" style="width:44px">${weight}</span><span style="font-size:18px;line-height:26px;font-weight:${weight}">${h(brand.identity.name.value)}</span></div>`,
    )
    .join('');
  const scale = typography.communicationScale.styles
    .map(
      (style) =>
        `<div class="row" style="align-items:baseline;gap:20px;padding:8px 0;border-top:1px solid var(--line)"><div style="width:150px;flex:none"><p class="small" style="font-weight:600">${h(style.id.charAt(0).toUpperCase() + style.id.slice(1))}</p><p class="mono dim">${style.size}/${style.lineHeight} · ${style.weight}${style.tracking !== '0' ? ` · ${h(style.tracking)}` : ''}</p></div><div style="font-size:${style.size}px;line-height:${style.lineHeight}px;font-weight:${style.weight};letter-spacing:${style.tracking === '0' ? 'normal' : style.tracking};${style.transform ? `text-transform:${style.transform};` : ''}white-space:nowrap;overflow:hidden;text-overflow:clip;min-width:0">${h(style.id === 'display' || style.id === 'title' ? 'Workflows you define' : brand.identity.tagline.value)}</div></div>`,
    )
    .join('');

  return `<div class="side">${titleBlock('Typography', lead('typography'))}
<p style="font-size:96px;line-height:100px;font-weight:600;letter-spacing:-.03em;margin-top:20px">Inter</p>
<p class="small" style="margin-top:12px">${h(typography.family.use)} ${h(typography.family.licence)}.</p>${status(typography.family)}
<p class="small" style="margin-top:10px">${h(typography.family.extendedUse.rule)}</p>${status(typography.family.extendedUse)}
<p class="small" style="margin-top:10px">${h(typography.family.productWord.fact)}</p>${status(typography.family.productWord)}
<h3>Weights</h3><div class="grid" style="grid-template-columns:1fr 1fr;gap:0 20px">${weights}</div></div>
<div class="main"><h3>Communication scale</h3><p class="small dim" style="margin-bottom:8px">${h(typography.communicationScale.summary)}</p>${status(typography.communicationScale)}<div style="margin-top:12px">${scale}</div>
<div class="row" style="margin-top:auto;gap:32px">${typography.rules.map((entry) => `<div class="grow">${rules([rule(entry.rule, entry)])}</div>`).join('')}</div></div>`;
}

export function productTypeSpread({ context, lead }) {
  const { brand, product } = context;
  const rows = product.css.textScale
    .map(
      (style) =>
        `<tr><td class="mono">--text-${h(style.id)}</td><td>${style.size}/${style.lineHeight}</td><td>${style.weight}</td><td class="dim">${h(style.tracking)}</td><td style="font-size:${style.size}px;line-height:${style.lineHeight}px;font-weight:${style.weight};letter-spacing:${style.tracking === '0' ? 'normal' : style.tracking};${style.id === 'section-label' ? 'text-transform:uppercase;' : ''}">${h(style.id.startsWith('code') ? 'nevo-specflow start' : 'Waiting for Tasks')}</td></tr>`,
    )
    .join('');

  return `<div class="side">${titleBlock('Typography in the product', lead('product-type'))}${status(brand.typography.productScale)}
<h3>Radii</h3><div class="row" style="gap:14px;flex-wrap:wrap">${product.css.radii
    .map(
      (radius) =>
        `<div><div style="width:56px;height:56px;background:var(--mist);border:1.5px solid var(--line-strong);border-radius:${radius.value}px"></div><p class="mono dim" style="margin-top:6px">${h(radius.id)}<br>${radius.value}px</p></div>`,
    )
    .join('')}</div>
<h3>Code (UI mono stack)</h3><p class="mono">${h(product.css.fontMono)}</p></div>
<div class="main"><div style="flex:1;min-height:0"><table class="data" style="height:100%"><tr><th>Token</th><th>Size</th><th>Weight</th><th>Tracking</th><th>Sample</th></tr>${rows}</table></div>
<p class="small dim" style="margin-top:12px">Read from ${h(brand.typography.productScale.readFrom.path)} at build time.</p></div>`;
}

export function iconographySpread({ context, c, lead }) {
  const { brand, product } = context;
  const { iconography } = brand;
  const grid = (icon) =>
    `<div class="stack" style="align-items:flex-start;gap:8px"><div style="position:relative;width:72px;height:72px;border-radius:12px;background:var(--mist);display:flex;align-items:center;justify-content:center">${lucideIcon(icon, { size: 48, colour: c.text })}</div><span class="mono dim">${h(icon.name)}</span></div>`;
  const sizes = product.css.iconSizes
    .map(
      (size) =>
        `<div class="stack" style="align-items:flex-start;gap:8px"><div style="height:84px;display:flex;align-items:flex-end">${lucideIcon(product.lucide[0], { size: size.value, colour: c.text })}</div><span class="mono dim">${h(size.id)} · ${size.value}px</span></div>`,
    )
    .join('');

  return `<div class="side">${titleBlock('Iconography', lead('iconography'))}
<p class="body" style="margin-top:16px;font-weight:600">${h(iconography.library.name)} · ${h(iconography.library.package)} ${h(iconography.library.version)} · ${h(iconography.library.style)}</p>${status(iconography.library)}
<div class="end">${rules(iconography.rules.map((entry) => rule(entry.rule, entry)))}</div></div>
<div class="main"><h3>Icons the product uses</h3><div class="row" style="flex-wrap:wrap;gap:20px">${product.lucide.map(grid).join('')}</div>${status(iconography.examples)}
<h3>Product sizes</h3><div class="row" style="gap:40px;align-items:flex-end">${sizes}</div>${status(iconography.productSizes)}
<h3>In communication: one highlight</h3><div class="row" style="gap:20px">${product.lucide
    .slice(0, 4)
    .map((icon, index) =>
      lucideIcon(icon, { size: 24, colour: index === 1 ? c.highlight : c.text }),
    )
    .join('')}</div></div>`;
}

export function geometrySpread({ context, c }) {
  const { brand, product, colours } = context;
  const { geometry } = brand;
  const plate = svg(
    560,
    440,
    bandsAndRibbon({
      prefix: 'book-geometry',
      brand,
      colours,
      mark: product.mark,
      width: 112,
      bands: [
        { x: 56, y: 40, height: 340, fill: colours.hex('deep-blue') },
        { x: 224, y: 120, height: 280, fill: c.surface },
        { x: 392, y: 70, height: 340, fill: colours.hex('teal') },
      ],
      ribbon: { from: 0, to: 2 },
    }),
  );
  const meanings = geometry.meanings
    .map(
      (meaning) =>
        `<div class="rule"><b>${h(meaning.shape.charAt(0).toUpperCase() + meaning.shape.slice(1))}</b> — ${h(meaning.means)}</div>`,
    )
    .join('');

  return `<div class="side">${titleBlock('Geometry', geometry.summary)}${status(geometry)}
<h3>What the shapes mean</h3>${meanings}
<h3>Measured</h3><p class="small">${h(geometry.bandRadiusRatio.fact)}</p>${status(geometry.bandRadiusRatio)}</div>
<div class="main"><div class="row" style="gap:32px"><div class="tile" style="width:560px;height:440px;background:var(--paper);outline:1px solid var(--line);outline-offset:-1px">${plate}</div>
<div class="grow">${rules([...geometry.rules.map((entry) => rule(entry.rule, { status: geometry.status })), rule(geometry.layout.rule, geometry.layout)])}</div></div></div>`;
}
