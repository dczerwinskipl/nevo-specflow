import {
  createResourceAuthoring,
  defineDesignResource,
  defineResourceRegistry,
} from '@nevo/figma-core/authoring';

import { nevoMarkVariants } from '../brand/resources';
import { iconNames, iconSizes, typographyVariantNames } from '../design-system/resources';

export const iconResource = defineDesignResource({
  id: 'Icon',
  kind: 'asset',
  variants: { name: iconNames, size: iconSizes },
});

export const typographyResource = defineDesignResource({
  id: 'Typography',
  kind: 'text-style',
  variants: { variant: typographyVariantNames },
});

export const nevoMarkAssetResource = defineDesignResource({
  id: 'NevoMarkAsset',
  kind: 'asset',
  variants: { variant: nevoMarkVariants },
});

export const nevoUiResourceRegistry = defineResourceRegistry(
  iconResource,
  typographyResource,
  nevoMarkAssetResource,
);

export const { assetRef, resourceSetRef, textStyleRef } =
  createResourceAuthoring(nevoUiResourceRegistry);
