// Colour maths for the brand generator: sRGB <-> OKLCH (same matrices as
// packages/specflow-ui/src/brand/nevo/palette.ts), WCAG 2 contrast and the derivations brand.json
// declares (`oklch` lightness steps and sRGB mixes). Plain functions, no dependencies.

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

export function parseHex(hex) {
  const match = /^#([\da-f]{6})$/i.exec(hex);
  if (!match) {
    throw new Error(`Not a #rrggbb colour: ${hex}`);
  }

  const value = match[1];

  return [0, 2, 4].map((index) => parseInt(value.slice(index, index + 2), 16));
}

export function toHex(channels) {
  return `#${channels
    .map((channel) =>
      Math.round(clamp(channel, 0, 255))
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;
}

const toLinear = (channel) => {
  const value = channel / 255;

  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
};

const fromLinear = (value) =>
  value <= 0.0031308 ? 12.92 * value : 1.055 * value ** (1 / 2.4) - 0.055;

export function relativeLuminance(hex) {
  const [red, green, blue] = parseHex(hex).map(toLinear);

  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

/** WCAG 2 contrast ratio (unrounded; compare thresholds against this value). */
export function contrastRatio(first, second) {
  const [lighter, darker] = [relativeLuminance(first), relativeLuminance(second)].sort(
    (a, b) => b - a,
  );

  return (lighter + 0.05) / (darker + 0.05);
}

/** The ratio as reported in generated files, e.g. `4.52:1`. */
export const formatRatio = (ratio) => `${ratio.toFixed(2)}:1`;

export function hexToOklch(hex) {
  const [red, green, blue] = parseHex(hex).map(toLinear);
  const l = Math.cbrt(0.4122214708 * red + 0.5363325363 * green + 0.0514459929 * blue);
  const m = Math.cbrt(0.2119034982 * red + 0.6806995451 * green + 0.1073969566 * blue);
  const s = Math.cbrt(0.0883024619 * red + 0.2817188376 * green + 0.6299787005 * blue);
  const lightness = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const b = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  const chroma = Math.hypot(a, b);
  const hue = chroma < 1e-4 ? 0 : ((((Math.atan2(b, a) * 180) / Math.PI) % 360) + 360) % 360;

  return { l: lightness, c: chroma, h: hue };
}

function oklchToLinear({ l, c, h }) {
  const angle = (h * Math.PI) / 180;
  const a = c * Math.cos(angle);
  const b = c * Math.sin(angle);
  const lRoot = l + 0.3963377774 * a + 0.2158037573 * b;
  const mRoot = l - 0.1055613458 * a - 0.0638541728 * b;
  const sRoot = l - 0.0894841775 * a - 1.291485548 * b;
  const [lc, mc, sc] = [lRoot ** 3, mRoot ** 3, sRoot ** 3];

  return [
    4.0767416621 * lc - 3.3077115913 * mc + 0.2309699292 * sc,
    -1.2684380046 * lc + 2.6097574011 * mc - 0.3413193965 * sc,
    -0.0041960863 * lc - 0.7034186147 * mc + 1.707614701 * sc,
  ];
}

const inGamut = (channels) => channels.every((value) => value >= -1e-6 && value <= 1 + 1e-6);

/** OKLCH -> hex; returns null when the colour is outside sRGB. */
export function oklchToHex(color) {
  const linear = oklchToLinear(color);
  if (!inGamut(linear)) {
    return null;
  }

  return toHex(linear.map((value) => clamp(fromLinear(clamp(value, 0, 1)), 0, 1) * 255));
}

export function formatOklch(hex) {
  const { l, c, h } = hexToOklch(hex);

  return `oklch(${(l * 100).toFixed(1)}% ${c.toFixed(3)} ${h.toFixed(1)})`;
}

/**
 * Evaluates a derivation declared in brand.json against the colours it references:
 * - `{ "oklch": { "from": id, "l": 0.56, "hue": 234.6, "maxChroma": 0.15, "chromaStep": 0.002 } }`
 *   keeps the hue, sets the lightness and takes the highest chroma (stepping down) inside sRGB;
 * - `{ "oklch": { "from": id, "dl": 0.07 } }` shifts the lightness, keeps chroma and hue;
 * - `{ "mix": { "colour": id, "ground": id, "amount": 0.5 } }` mixes in sRGB, as alpha over a ground.
 */
export function deriveColour(derivation, lookup) {
  if (derivation.oklch) {
    const spec = derivation.oklch;
    const base = hexToOklch(lookup(spec.from));
    if (spec.dl !== undefined) {
      const hex = oklchToHex({ l: base.l + spec.dl, c: base.c, h: base.h });
      if (!hex) {
        throw new Error(`Derivation from ${spec.from} leaves sRGB`);
      }

      return hex;
    }

    const hue = spec.hue ?? base.h;
    for (let chroma = spec.maxChroma; chroma > 0; chroma -= spec.chromaStep) {
      const hex = oklchToHex({ l: spec.l, c: chroma, h: hue });
      if (hex) {
        return hex;
      }
    }

    throw new Error(`No in-gamut chroma for derivation from ${spec.from}`);
  }

  if (derivation.mix) {
    const { colour, ground, amount } = derivation.mix;
    const top = parseHex(lookup(colour));
    const bottom = parseHex(lookup(ground));

    return toHex(top.map((value, index) => value * amount + bottom[index] * (1 - amount)));
  }

  throw new Error(`Unknown derivation: ${JSON.stringify(derivation)}`);
}
