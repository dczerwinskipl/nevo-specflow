/** A byte count for people: bytes, kB, MB or GB in the reader's language ("12 kB", "1.4 MB"). */
export function formatFileSize(bytes: number, locale?: string): string {
  // `Intl` spells the byte unit out ("27 byte"); the symbol reads the same in both languages.
  if (bytes < 1000) {
    return `${new Intl.NumberFormat(locale).format(bytes)} B`;
  }

  const [value, unit] =
    bytes < 1000 ** 2
      ? [bytes / 1000, 'kilobyte']
      : bytes < 1000 ** 3
        ? [bytes / 1000 ** 2, 'megabyte']
        : [bytes / 1000 ** 3, 'gigabyte'];

  return new Intl.NumberFormat(locale, {
    style: 'unit',
    unit,
    unitDisplay: 'short',
    maximumFractionDigits: 1,
  }).format(value);
}
