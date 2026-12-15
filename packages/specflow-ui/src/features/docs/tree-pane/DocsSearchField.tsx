import { useEffect, useRef, type Ref } from 'react';
import { TreeSearchBar, TreeSearchField } from '../../../shared/document-tree';

/** Touch is the primary input: the field is typed on a software keyboard (as in the switchers). */
const touchPrimaryInputQuery = '(pointer: coarse)';

/**
 * The tree pane's fixed search field above the list viewport, without a separate surface.
 * The software keyboard closes, keeping the text, on Enter (touch
 * only; a hardware keyboard keeps its focus) and when a touch drag starts outside the block, which
 * scrolls the results. Opening a result closes it too (`DocsSearchPanel`).
 */
export function DocsSearchField({
  inputRef,
  label,
  maxLength,
  value,
  onChange,
  onClear,
}: {
  inputRef: Ref<HTMLInputElement>;
  label: string;
  maxLength: number;
  value: string;
  onChange: (value: string) => void;
  onClear: () => void;
}) {
  const block = useRef<HTMLDivElement>(null);

  // A touch drag is the document's (an external system): while the field holds the keyboard, a
  // drag that starts outside the block scrolls the results, and the keyboard gives way to them.
  useEffect(() => {
    const dismiss = (event: TouchEvent) => {
      const input = document.activeElement;
      if (
        input instanceof HTMLInputElement &&
        block.current?.contains(input) &&
        !(event.target instanceof Node && block.current.contains(event.target))
      ) {
        input.blur();
      }
    };

    document.addEventListener('touchmove', dismiss, { passive: true });

    return () => document.removeEventListener('touchmove', dismiss);
  }, []);

  return (
    <TreeSearchBar
      ref={block}
      onKeyDown={(event) => {
        if (
          event.key === 'Enter' &&
          // An Enter that confirms an IME composition is not a search.
          !event.nativeEvent.isComposing &&
          event.target instanceof HTMLInputElement &&
          window.matchMedia(touchPrimaryInputQuery).matches
        ) {
          event.preventDefault();
          event.target.blur();
        }
      }}
    >
      <TreeSearchField
        className="flex-1"
        inputRef={inputRef}
        label={label}
        maxLength={maxLength}
        value={value}
        onChange={onChange}
        onClear={onClear}
      />
    </TreeSearchBar>
  );
}
