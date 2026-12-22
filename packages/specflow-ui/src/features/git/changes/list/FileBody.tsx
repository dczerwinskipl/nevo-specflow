import { useMemo, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import type { CommitChangedFile } from '@nevo/specflow-contracts/documents';
import { Button, InlineNote, Skeleton, Typography, cn } from '@nevo/ui';
import { DiffPane, type DiffMemory } from '../diff/DiffPane';
import { isTypeChange } from '../loading/patchNeed';
import { typeChangeAsOneSection } from '../loading/typeChangePatch';
import { useFilePatch, type FileHydration } from '../loading/useFileHydration';
import { SKELETON_BAR, estimatedDiffRows, expectedDiffHeight } from '../loading/skeleton';
import { formatFileSize } from '../../../../shared/file-size/formatFileSize';

/** How every diff of the list is shown: decided once by the viewer. */
export interface DiffPresentation {
  readonly mode: 'unified' | 'split';
  readonly wrap: boolean;
  /** One code line, in px (`text-code-md`'s line height). */
  readonly lineHeight: number;
  /** How many code lines one viewport of the list holds: a skeleton is at most that high. */
  readonly viewportLines: number;
  /** The layout the diffs are measured in (`diffLayout`): the read, the list's width, mode, Wrap. */
  readonly layout: string;
}

/**
 * The rendered diff's line-number gutter, in px as laid out: one number under 640 px
 * (`.nevo-diff--one-gutter` in `diffView.css`), the old and the new number from 640 px.
 */
const GUTTER_WIDTH = { narrow: 33, wide: 48 } as const;

/**
 * Lines standing for a patch on its way, at the height its diff is expected to take
 * (changes-viewer.md, "Loading"): the diff's own geometry, its gutter band at the gutter's width
 * with a line number's bar in each row and the code's bars after it.
 */
function DiffSkeleton({
  file,
  narrow,
  presentation,
}: {
  readonly file: CommitChangedFile;
  readonly narrow: boolean;
  readonly presentation: DiffPresentation;
}) {
  const rows = estimatedDiffRows(file, presentation.mode, presentation.viewportLines);
  const gutter = narrow ? GUTTER_WIDTH.narrow : GUTTER_WIDTH.wide;

  return (
    <div
      className="nevo-diff grid content-start"
      aria-hidden="true"
      data-changes-skeleton=""
      style={{ height: rows * presentation.lineHeight }}
    >
      {/* Every row of its height (at most a viewport's): no empty band under the lines. */}
      {Array.from({ length: rows }, (_, index) => (
        <div key={index} className="flex items-center" style={{ height: presentation.lineHeight }}>
          {/* The gutter band of the rendered diff (`--nevo-diff-band`), numbers right-aligned. */}
          <span
            className="flex h-full shrink-0 items-center justify-end pr-1.5"
            style={{ width: gutter, backgroundImage: 'var(--nevo-diff-band)' }}
          >
            <Skeleton className={cn('h-2 w-3', SKELETON_BAR)} />
          </span>
          <span className="flex min-w-0 flex-1 items-center pl-4">
            <Skeleton
              className={cn('h-2.5', SKELETON_BAR)}
              style={{ width: `${30 + ((index * 37) % 55)}%` }}
            />
          </span>
        </div>
      ))}
    </div>
  );
}

/**
 * An expanded card's body before it is mounted, or its diff while it is far from the viewport: one
 * element at the skeleton's height, or at the height the diff took when it was last rendered.
 */
export function BodyPlaceholder({
  file,
  presentation,
  height,
}: {
  readonly file: CommitChangedFile;
  readonly presentation: DiffPresentation;
  readonly height?: number | undefined;
}) {
  const rows = estimatedDiffRows(file, presentation.mode, presentation.viewportLines);

  return (
    <div
      className="nevo-diff"
      aria-hidden="true"
      data-changes-skeleton=""
      style={{ height: height ?? rows * presentation.lineHeight }}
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
  if (file.hidden) {
    return t('git.changes.hidden');
  }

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
 * way, or one line in its place (changes-viewer.md, "States"). Its element is the one the list's
 * renderer window follows: the patch is read once the body comes near the viewport, unless an
 * explicit request or the background preload read it first, and the diff is rendered only while it
 * is near.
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
  // A rendered diff's height depends on how it is laid out: one recorded in another layout is not
  // used for the placeholder.
  const { layout } = presentation;
  const rendererWindow = hydration.window;
  const memory: DiffMemory = useMemo(
    () => ({
      measure: (root) => rendererWindow.measure(root, file.path, layout),
      takeScroll: () => rendererWindow.takeScroll(file.path, layout),
      keepScroll: (lefts) => rendererWindow.keepScroll(file.path, layout, lefts),
    }),
    [rendererWindow, file.path, layout],
  );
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

    // A diff renders only while its card is near the viewport (`RendererWindow`): thousands of
    // expanded cards keep a placeholder each, not a diff each, at the height their diff last took.
    if (!near) {
      return (
        <BodyPlaceholder
          file={file}
          presentation={presentation}
          height={rendererWindow.heightOf(file.path, layout)}
        />
      );
    }

    const patch = query.data;
    if (!patch) {
      return <DiffSkeleton file={file} narrow={narrow} presentation={presentation} />;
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
        patch={isTypeChange(file) ? typeChangeAsOneSection(patch.patch) : patch.patch}
        mode={presentation.mode}
        wrap={presentation.wrap}
        narrow={narrow}
        label={t('git.changes.diffOf', { path: file.path })}
        estimatedHeight={
          rendererWindow.heightOf(file.path, layout) ??
          expectedDiffHeight(file, presentation.mode, presentation.lineHeight)
        }
        memory={memory}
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
