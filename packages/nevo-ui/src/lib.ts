import { clsx, type ClassValue } from 'clsx';
import { extendTailwindMerge, validators } from 'tailwind-merge';
import { appearances } from './design-system/appearances';
import { typographyVariantNames } from './design-system/resources';

const backgroundImagePrefix = '--background-image-';
const backgroundImages = [
  ...new Set(
    Object.values(appearances).flatMap(({ themes, shared }) =>
      [shared, ...Object.values(themes)].flatMap((tokens) =>
        Object.keys(tokens)
          .filter((name) => name.startsWith(backgroundImagePrefix))
          .map((name) => name.slice(backgroundImagePrefix.length)),
      ),
    ),
  ),
];

const mergeClasses = extendTailwindMerge({
  extend: {
    theme: {
      text: [...typographyVariantNames],
      // Geometry utility prefixes are unambiguous. Accept named tokens from the theme without
      // keeping a second inventory beside CSS; text needs its explicit size list to preserve colour.
      radius: [validators.isAnyNonArbitrary],
      spacing: [validators.isAnyNonArbitrary],
    },
    // A named image and a background colour are independent, even though both use `bg-*`.
    classGroups: { 'bg-image': [{ bg: backgroundImages }] },
  },
});

export function cn(...inputs: ClassValue[]) {
  return mergeClasses(clsx(inputs));
}
