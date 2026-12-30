import { useId, useState } from 'react';
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { EditorState, Transaction } from '@codemirror/state';
import { EditorView, keymap } from '@codemirror/view';
import { EmptyState, IconButton, MarkdownDocument } from '@nevo/ui';
import { useTranslation } from 'react-i18next';
import { useMarkdownLabels } from '../../../../i18n/useMarkdownLabels';
import { CodeView } from '../../../../shared/code-view';

/** The limit of the request (the contract's `CreateChangeRequestRequest`). */
const DESCRIPTION_MAX = 65_536;

/** What is typed or pasted goes in up to the limit, as in a text field, with the caret after it. */
const upToTheLimit = EditorState.transactionFilter.of((transaction) => {
  const { changes, newDoc, startState } = transaction;
  if (!transaction.docChanged || newDoc.length <= DESCRIPTION_MAX) {
    return transaction;
  }

  let room = DESCRIPTION_MAX - startState.doc.length;
  changes.iterChanges((from, to) => {
    room += to - from;
  });
  let caret = 0;
  let moved = 0;
  const fitting: { from: number; to: number; insert: string }[] = [];
  changes.iterChanges((from, to, _fromNew, _toNew, inserted) => {
    // Half of a character that takes two places is none.
    const insert = inserted
      .sliceString(0, Math.min(Math.max(room, 0), inserted.length))
      .replace(/[\uD800-\uDBFF]$/, '');
    room -= insert.length;
    fitting.push({ from, to, insert });
    moved += insert.length - (to - from);
    caret = to + moved;
  });
  const event = transaction.annotation(Transaction.userEvent);

  return {
    changes: fitting,
    selection: { anchor: caret },
    scrollIntoView: transaction.scrollIntoView,
    ...(event === undefined ? {} : { userEvent: event }),
  };
});

/** What a text field has: Undo, spelling and capital letters on a phone. Tab leaves the field. */
const writing = () => ({
  extensions: [
    history(),
    keymap.of([...defaultKeymap, ...historyKeymap]),
    upToTheLimit,
    EditorView.contentAttributes.of({
      spellcheck: 'true',
      autocorrect: 'on',
      autocapitalize: 'sentences',
    }),
  ],
  // The on-screen keyboard makes it lower: the line that is being written stays in view.
  attach: (view: EditorView) => {
    if (typeof ResizeObserver === 'undefined') {
      return () => undefined;
    }

    const observer = new ResizeObserver(() => {
      if (view.hasFocus) {
        view.dispatch({ effects: EditorView.scrollIntoView(view.state.selection.main) });
      }
    });
    observer.observe(view.dom);

    return () => observer.disconnect();
  },
});

/** The description as the host renders it: one element in the preview and while it cannot change. */
function RenderedDescription({ value, labelId }: { value: string; labelId: string }) {
  const { t } = useTranslation();
  const labels = useMarkdownLabels();

  return (
    // It scrolls between the edges of the dialog; its focus ring is inside them.
    <div
      role="region"
      aria-labelledby={labelId}
      tabIndex={0}
      data-description="rendered"
      className="scrollbar-subtle -mx-5 min-h-28 flex-[1_1_0px] overflow-y-auto border-y border-t-transparent border-b-divider px-5 pt-control-padding-default pb-3 outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus-ring"
    >
      {value.trim() === '' ? (
        <EmptyState
          variant="inline"
          className="p-0"
          title={t('git.changeRequests.create.noDescription')}
        />
      ) : (
        <MarkdownDocument
          source={value}
          labels={labels}
          textSize="compact"
          headingSize="compact"
          headingOffset={2}
          relativeHeadings
        />
      )}
    </div>
  );
}

/**
 * The description of a pull request: Markdown to write, with a switch to see it rendered, and only
 * rendered while it cannot be changed (`readOnly`). It takes the height the dialog has left.
 */
export function DescriptionField({
  value,
  onChange,
  readOnly,
}: {
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly readOnly: boolean;
}) {
  const { t } = useTranslation();
  const labelId = useId();
  const [preview, setPreview] = useState(false);
  const isRendered = readOnly || preview;
  const label = t('git.changeRequests.create.description');
  const action = preview
    ? t('git.changeRequests.create.editDescription')
    : t('documents.actions.preview');

  return (
    <div className="flex min-w-0 flex-[1_0_auto] flex-col gap-1.5">
      <div className="relative flex font-sans text-label-sm text-content-secondary">
        <span id={labelId}>{label}</span>
        {readOnly ? null : (
          // Taller than the line of the label: it takes no room, so nothing moves without it.
          <span className="absolute top-1/2 -right-1 flex -translate-y-1/2">
            <IconButton
              size="xs"
              icon={preview ? 'edit' : 'eye'}
              aria-label={action}
              title={action}
              onClick={() => setPreview(!preview)}
            />
          </span>
        )}
      </div>
      {/* Hidden, not removed: the caret and Undo are there when the text can be changed again. */}
      <div className="relative min-h-28 flex-[1_1_0px]" hidden={isRendered}>
        <CodeView
          value={value}
          onChange={onChange}
          language="markdown"
          label={label}
          lineNumbers={false}
          activeLine={false}
          setup={writing}
          // The surface of the text field above it, not the one of a document's source.
          className="absolute inset-0 overflow-hidden rounded-control border border-solid border-control-edge bg-surface-field shadow-(--shadow-recessed) has-[:focus-visible]:border-focus-ring"
          mountProps={{ 'data-description': 'editor' }}
        />
      </div>
      {isRendered ? <RenderedDescription value={value} labelId={labelId} /> : null}
    </div>
  );
}
