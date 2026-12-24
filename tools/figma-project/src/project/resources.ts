import { createResourceAuthoring, defineResourceRegistry } from '@nevo/figma-core/authoring';
import {
  iconResource,
  nevoMarkAssetResource,
  nevoUiResourceRegistry,
  typographyResource,
} from '@nevo/ui/figma/resources';

export { iconResource, nevoMarkAssetResource, typographyResource };

export const projectResourceRegistry = defineResourceRegistry(...nevoUiResourceRegistry);

export const { assetRef, resourceSetRef, textStyleRef } =
  createResourceAuthoring(projectResourceRegistry);
