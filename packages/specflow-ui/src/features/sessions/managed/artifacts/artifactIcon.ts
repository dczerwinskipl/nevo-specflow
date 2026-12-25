import type { ArtifactType } from '@nevo/specflow-contracts/sessions';
import { productIcons } from '../../../../shared/product-icons';

/** The icon of an artifact wherever it is named: in the panel and under an answer. */
export const artifactIcon = (type: ArtifactType) =>
  type === 'image' ? 'image' : productIcons.artifacts;
