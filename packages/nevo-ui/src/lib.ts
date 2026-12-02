import { clsx, type ClassValue } from 'clsx';
import { extendTailwindMerge, validators } from 'tailwind-merge';
import { typographyVariantNames } from './design-system/resources';

const mergeClasses = extendTailwindMerge({
  extend: {
    theme: {
      text: [...typographyVariantNames],
      // Geometry utility prefixes are unambiguous. Accept named tokens from the theme without
      // keeping a second inventory beside CSS; text needs its explicit size list to preserve colour.
      radius: [validators.isAnyNonArbitrary],
      spacing: [validators.isAnyNonArbitrary],
    },
  },
});

export function cn(...inputs: ClassValue[]) {
  return mergeClasses(clsx(inputs));
}
