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

const mergeClasses = extendTailwindMerge<'text-control-hook' | 'embedded-text-control-hook'>({
  extend: {
    theme: {
      text: [...typographyVariantNames, 'tab'],
      // Geometry utility prefixes are unambiguous. Accept named tokens from the theme without
      // keeping a second inventory beside CSS; text needs its explicit size list to preserve colour.
      radius: [validators.isAnyNonArbitrary],
      spacing: [validators.isAnyNonArbitrary],
    },
    // A named image and a background colour are independent, even though both use `bg-*`.
    classGroups: {
      'bg-image': [{ bg: backgroundImages }],
      // These component CSS hooks are not text colours. Keep their focus/invalid rules when
      // the same control also declares a typography size and a foreground colour.
      'text-control-hook': ['text-input', 'text-area'],
      'embedded-text-control-hook': ['text-area-embedded'],
    },
  },
});

export function cn(...inputs: ClassValue[]) {
  return mergeClasses(clsx(inputs));
}
