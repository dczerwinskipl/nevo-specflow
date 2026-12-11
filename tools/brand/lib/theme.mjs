// Resolves the communication theme roles (brand.json colour.communication.themes) to hex values,
// plus the communication type scale as inline styles. Artwork picks colours only through these.
export function themeColours(brand, colours, theme) {
  const roles = brand.colour.communication.themes[theme];
  if (!roles) {
    throw new Error(`brand: no communication theme "${theme}"`);
  }

  return {
    theme,
    ...Object.fromEntries(Object.entries(roles).map(([role, id]) => [role, colours.hex(id)])),
  };
}

/** The product status colour of a theme (communication states reuse them, for state only). */
export function stateColour(product, theme, role) {
  const hex = product.themes[theme][`status-${role}`];
  if (!hex) {
    throw new Error(`brand: no product status colour ${role} in ${theme}`);
  }

  return hex;
}

/** Inline CSS properties for a communication type style, optionally scaled. */
export function typeStyle(brand, id, scale = 1) {
  const entry = brand.typography.communicationScale.styles.find((candidate) => candidate.id === id);
  if (!entry) {
    throw new Error(`brand: no communication type style "${id}"`);
  }

  return {
    'font-size': entry.size * scale,
    'line-height': `${entry.lineHeight * scale}px`,
    'font-weight': entry.weight,
    'letter-spacing': entry.tracking === '0' ? undefined : entry.tracking,
    'text-transform': entry.transform,
  };
}
