import { Icon } from '@nevo/ui';
import { documentTypeIcon, productIcons } from '../../../shared/product-icons';

/** The icon a document type declares, else the one of a document. */
export function DocumentTypeGlyph({ icon }: { icon: string | undefined }) {
  return <Icon name={documentTypeIcon(icon) ?? productIcons.document.item} size="sm" />;
}
