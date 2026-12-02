import { message, type Message } from '../../../../../i18n/message';
import { entryNameError } from '../../tree/documentTreePolicy';

/** Complete path relative to the specification; only the last segment gets a default extension. */
export function finalDocumentPath(path: string): string {
  const name = path.split('/').at(-1) ?? '';

  return name && !name.includes('.') ? `${path}.md` : path;
}

/** Advisory form validation; the Runtime remains authoritative for paths and filesystem access. */
export function newDocumentPathError(
  path: string,
  formats: readonly string[],
): Message | undefined {
  if (!path) {
    return undefined;
  }

  const segments = path.split('/');
  if (
    segments.some((segment) => !segment) ||
    segments.length > 9 ||
    finalDocumentPath(path).length > 500 ||
    !path.isWellFormed() ||
    /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\uFFFD]/u.test(path) ||
    segments[0]?.toLowerCase() === 'tasks'
  ) {
    return message('documents.newDocument.pathInvalid');
  }

  for (const [index, segment] of segments.entries()) {
    const last = index === segments.length - 1;
    if (/[. ]$/.test(segment)) {
      return message('documents.tree.nameError.trailing');
    }

    if (new TextEncoder().encode(last ? finalDocumentPath(segment) : segment).length > 200) {
      return message('documents.newDocument.segmentTooLong');
    }

    const error = entryNameError(segment, last ? 'document' : 'folder', formats);
    if (error) {
      return error;
    }
  }

  return undefined;
}
