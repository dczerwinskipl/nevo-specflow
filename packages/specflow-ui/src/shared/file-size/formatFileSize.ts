/** A byte count for people: bytes, kB or MB in the reader's language ("12 kB", "1.4 MB"). */
export function formatFileSize(bytes: number, locale?: string): string {
  // `Intl` spells the byte unit out ("27 byte"); the symbol reads the same in both languages.
  if (bytes < 1000) {
    return `${new Intl.NumberFormat(locale).format(bytes)} B`;
  }

  const [value, unit] =
    bytes < 1000 * 1000 ? [bytes / 1000, 'kilobyte'] : [bytes / (1000 * 1000), 'megabyte'];

  return new Intl.NumberFormat(locale, {
    style: 'unit',
    unit,
    unitDisplay: 'short',
    maximumFractionDigits: 1,
  }).format(value);
}
