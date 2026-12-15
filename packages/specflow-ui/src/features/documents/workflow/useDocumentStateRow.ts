import { useCallback } from 'react';
import type { TreeRowState } from '../../../shared/document-tree';
import { useMessage } from '../../../i18n/message';
import type { DocumentStateLabel } from './documentState';

export interface DocumentStateRow {
  /** A content fact attached to the existing document glyph, never a separate control. */
  readonly glyphMark?: string;
  /** The row's trailing label; undefined when the document carries none. */
  readonly state: TreeRowState | undefined;
  /** Tooltip lines that follow the row's own (the full label, the gate, missing sections). */
  readonly details: readonly string[];
}

/**
 * Translates a {@link DocumentStateLabel} into what `TreeDocumentRow` takes. In a narrow row the
 * label shortens beside the active step on screen. `inspect` separates the content glyph marker
 * from a compact workflow control whose disclosure keeps the full detail.
 */
export function useDocumentStateRow(
  narrow: 'short' | 'inspect' = 'short',
): (label: DocumentStateLabel | undefined) => DocumentStateRow {
  const text = useMessage();

  return useCallback(
    (label) => {
      if (!label) {
        return { state: undefined, details: [] };
      }

      const full = text(label.text);
      const short = text(label.short);

      return {
        ...(narrow === 'inspect' && label.content ? { glyphMark: text(label.content) } : {}),
        state:
          narrow === 'inspect' && !label.workflow
            ? undefined
            : {
                text: narrow === 'inspect' && label.workflow ? text(label.workflow.summary) : full,
                tone: label.tone,
                ...(narrow === 'inspect' && label.workflow
                  ? {
                      disclosure: {
                        icon: label.workflow.icon,
                        title: full,
                        details: label.details.map(text).filter((line) => line !== full),
                      },
                    }
                  : {}),
                // One text when the narrow form is the same.
                ...(narrow === 'short' && short !== full ? { shortText: short } : {}),
              },
        details: label.details.map(text),
      };
    },
    [narrow, text],
  );
}
