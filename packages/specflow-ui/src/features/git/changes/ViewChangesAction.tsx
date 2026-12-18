import { useTranslation } from 'react-i18next';
import { useRuntimeMode } from '../../../app/useRuntimeMode';
import { TextAction } from '../../../shared/actions';

/**
 * Whether this Runtime offers the Changes viewer: only the project Runtime reads a checkout's
 * commits; the demo has none, so it shows no View changes (#418).
 */
export function useChangesViewerOffered(): boolean {
  return useRuntimeMode() === 'project';
}

/**
 * "View changes ›" of a committed attempt or a branch commit (changes-viewer.md, "Where the viewer
 * opens"): the same text action in every host. Rendered only in the project Runtime; the caller renders it only for a commit with a sha.
 * `focusKey` lets Back return focus to it after its screen was replaced or remounted.
 */
export function ViewChangesAction({
  sha,
  onOpen,
  className,
  actionClassName,
}: {
  /** The commit it opens (its focus identity). */
  readonly sha: string;
  readonly onOpen: () => void;
  /** Places the action in its row. */
  readonly className?: string;
  /** Sizes the text action itself, as a history line's other inline actions (`min-h-6`). */
  readonly actionClassName?: string;
}) {
  const { t } = useTranslation();
  const offered = useChangesViewerOffered();
  if (!offered) {
    return null;
  }

  return (
    <span className={className} data-focus-key={`view-changes:${sha}`}>
      <TextAction
        chevron="navigate"
        className={actionClassName}
        onClick={onOpen}
        data-view-changes={sha}
      >
        {t('git.changes.viewChanges')}
      </TextAction>
    </span>
  );
}
