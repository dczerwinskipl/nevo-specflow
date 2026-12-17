import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import type { CommitChangedFile } from '@nevo/specflow-contracts/documents';
import { Button, InlineNote, Skeleton, Typography } from '@nevo/ui';
import { DiffPane } from '../diff/DiffPane';
import { useFilePatch, type FileHydration } from '../loading/useFileHydration';
import { estimatedDiffRows, expectedDiffHeight } from '../loading/skeleton';
import { formatFileSize } from '../../../../shared/file-size/formatFileSize';

/** How every diff of the list is shown: decided once by the viewer. */
export interface DiffPresentation {
  readonly mode: 'unified' | 'split';
  readonly wrap: boolean;
  /** One code line, in px (`text-code-md`'s line height). */
  readonly lineHeight: number;
  /** How many code lines one viewport of the list holds: a skeleton is at most that high. */
  readonly viewportLines: number;
}

/** The skeleton lines drawn at most: the rest of its height stays empty (a few nodes per card). */
const SKELETON_LINES = 6;

/** Lines standing for a patch on its way, at the height its diff is expected to take (changes-viewer.md, "Loading"). */
function DiffSkeleton({
  file,
  presentation,
}: {
  readonly file: CommitChangedFile;
  readonly presentation: DiffPresentation;
}) {
  const rows = estimatedDiffRows(file, presentation.mode, presentation.viewportLines);

  return (
    <div
      className="nevo-diff grid content-start"
      aria-hidden="true"
      data-changes-skeleton=""
      style={{ height: rows * presentation.lineHeight }}
    >
      {Array.from({ length: Math.min(rows, SKELETON_LINES) }, (_, index) => (
        <div
          key={index}
          className="flex items-center gap-3 px-3"
          style={{ height: presentation.lineHeight }}
        >
          <Skeleton className="h-3 w-6" />
          <Skeleton className="h-3" style={{ width: `${30 + ((index * 37) % 55)}%` }} />
        </div>
      ))}
    </div>
  );
}

/** An expanded card's body before it is mounted: one element at the skeleton's height. */
export function BodyPlaceholder({
  file,
  presentation,
}: {
  readonly file: CommitChangedFile;
  readonly presentation: DiffPresentation;
}) {
  const rows = estimatedDiffRows(file, presentation.mode, presentation.viewportLines);

  return (
    <div
      className="nevo-diff"
      aria-hidden="true"
      data-changes-skeleton=""
      style={{ height: rows * presentation.lineHeight }}
    />
  );
}

/** One muted line in place of the diff, with its action where there is one (changes-viewer.md, "States"). */
function BodyLine({
  children,
  action,
}: {
  readonly children: ReactNode;
  readonly action?: ReactNode;
}) {
  return (
    <div
      className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3"
      data-changes-file-line=""
    >
      <Typography
        as="p"
        variant="body-sm"
        className="text-content-secondary [overflow-wrap:anywhere]"
      >
        {children}
      </Typography>
      {action}
    </div>
  );
}

const shortId = (id: string | undefined) => (id ? id.slice(0, 7) : '—');

/** The line of a file whose change has no text diff: the manifest alone says what changed. */
function lineOf(file: CommitChangedFile, t: TFunction, locale?: string) {
  if (file.binary) {
    const sizes = [file.oldSize, file.newSize]
      .filter((size): size is number => size !== undefined)
      .map((size) => formatFileSize(size, locale))
      .join(' → ');

    return sizes ? t('git.changes.binary', { sizes }) : t('git.changes.binaryNoSize');
  }

  if (file.object === 'submodule') {
    return t('git.changes.submodule', {
      from: shortId(file.submodule?.old),
      to: shortId(file.submodule?.new),
    });
  }

  if (file.object === 'symlink') {
    return t('git.changes.symlink', {
      from: file.symlink?.oldTarget ?? '—',
      to: file.symlink?.newTarget ?? '—',
    });
  }

  if (file.previousPath !== undefined) {
    return file.status === 'C'
      ? t('git.changes.copiedOnly', { path: file.previousPath })
      : t('git.changes.renamedOnly', { path: file.previousPath });
  }

  if (file.oldMode && file.newMode && file.oldMode !== file.newMode) {
    return t('git.changes.modeOnly', { from: file.oldMode, to: file.newMode });
  }

  if (file.status === 'A' || file.status === 'D') {
    return t('git.changes.emptyFile');
  }

  return t('git.changes.noContentChange');
}

/**
 * An expanded card's body: the diff, a skeleton at its expected height while the patch is on its
 * way, or one line in its place (changes-viewer.md, "States"). Its element is the one the list's viewport
 * watcher follows: the patch is read once the body comes near the viewport, unless an explicit
 * request or the background preload read it first.
 */
export function FileBody({
  file,
  loaded,
  narrow,
  hydration,
  presentation,
  onLoadDiff,
}: {
  readonly file: CommitChangedFile;
  readonly loaded: boolean;
  readonly narrow: boolean;
  readonly hydration: FileHydration;
  readonly presentation: DiffPresentation;
  readonly onLoadDiff: () => void;
}) {
  const { t, i18n } = useTranslation();
  const { need, query, ref, near } = useFilePatch(hydration, file, loaded);
  const locale = i18n.resolvedLanguage;
  const loadDiff = (
    <Button variant="secondary" size="sm" onClick={onLoadDiff}>
      {t('git.changes.loadDiff')}
    </Button>
  );

  const body = (() => {
    if (need === 'none') {
      return <BodyLine>{lineOf(file, t, locale)}</BodyLine>;
    }

    if (need === 'load-diff') {
      const lines = file.additions + file.deletions;

      return (
        <BodyLine action={loadDiff}>
          {t('git.changes.large', {
            count: lines,
            lines: new Intl.NumberFormat(locale).format(lines),
          })}
        </BodyLine>
      );
    }

    if (query.isError) {
      return (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
          <InlineNote tone="danger">{t('git.changes.patchFailed')}</InlineNote>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => hydration.request(file, need === 'full')}
          >
            {t('git.changes.retry')}
          </Button>
        </div>
      );
    }

    // A patch read in the background renders once its card comes near the viewport: thousands of
    // expanded cards keep a skeleton each, not a diff each.
    if (!near) {
      return <BodyPlaceholder file={file} presentation={presentation} />;
    }

    const patch = query.data;
    if (!patch) {
      return <DiffSkeleton file={file} presentation={presentation} />;
    }

    if (patch.state === 'missing') {
      return <BodyLine>{t('git.changes.patchMissing')}</BodyLine>;
    }

    if (patch.state === 'too-large') {
      const size = formatFileSize(patch.limitBytes, locale);

      return patch.limit === 'hard' ? (
        <BodyLine>{t('git.changes.tooLargeHard', { size })}</BodyLine>
      ) : (
        <BodyLine action={loadDiff}>{t('git.changes.largerThan', { size })}</BodyLine>
      );
    }

    return (
      <DiffPane
        path={file.path}
        previousPath={file.previousPath}
        patch={patch.patch}
        mode={presentation.mode}
        wrap={presentation.wrap}
        narrow={narrow}
        label={t('git.changes.diffOf', { path: file.path })}
        estimatedHeight={expectedDiffHeight(file, presentation.mode, presentation.lineHeight)}
      />
    );
  })();

  // A rename or copy with content changes says where it came from, above its diff.
  const origin =
    need !== 'none' && file.previousPath !== undefined ? (
      <Typography
        as="p"
        variant="body-sm"
        className="px-4 pt-2 pb-1 text-content-muted [overflow-wrap:anywhere]"
      >
        {file.status === 'C'
          ? t('git.changes.copiedFrom', { path: file.previousPath })
          : t('git.changes.renamedFrom', { path: file.previousPath })}
      </Typography>
    ) : null;

  return (
    <div ref={ref} className="min-w-0" data-changes-body={file.path}>
      {origin}
      {body}
    </div>
  );
}
