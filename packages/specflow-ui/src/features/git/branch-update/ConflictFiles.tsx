import { useState } from 'react';
import { Badge, Icon, cn } from '@nevo/ui';
import { useTranslation } from 'react-i18next';
import { DisclosureToggle } from '../../../shared/actions';
import { FullPath } from './paths';
import type { ConflictFile, ConflictKind } from './statusView';

/** Resolved, or kept as Git left it: nothing left for the owner to do on the file. */
const settled = (file: ConflictFile): boolean =>
  file.state === 'resolved' || file.state === 'accepted';

/** Up to this many conflicts the file list starts open; a longer one starts closed. */
const LIST_OPEN = 10;

function KindBadge({ kind }: { readonly kind: ConflictKind }) {
  const { t } = useTranslation();
  const label =
    kind === 'binary'
      ? t('git.branchUpdate.kindBinary')
      : kind === 'delete-modify'
        ? t('git.branchUpdate.kindDeleteModify')
        : kind === 'rename'
          ? t('git.branchUpdate.kindRename')
          : t('git.branchUpdate.kindContent');

  return (
    <Badge size="compact" tone="neutral">
      {label}
    </Badge>
  );
}

/** How a file of the list opens its content with the conflict markers. */
export interface OpenConflictFile {
  readonly selected: string | undefined;
  readonly onOpen: (path: string) => void;
}

/**
 * The conflict set C, pinned at `conflicts`, under its status and actions: closed when long, so
 * hundreds of files never push the actions away; scrolls inside when open.
 */
export function ConflictFiles({
  conflicts,
  open: opening,
}: {
  readonly conflicts: readonly ConflictFile[];
  readonly open: OpenConflictFile;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(conflicts.length <= LIST_OPEN);

  return (
    <div className="grid gap-2" data-branch-update-files="">
      <div>
        <DisclosureToggle expanded={open} onClick={() => setOpen((current) => !current)}>
          {t('git.branchUpdate.conflictFiles', { count: conflicts.length })}
        </DisclosureToggle>
      </div>
      {open ? (
        <ul
          className={`grid gap-1 text-body-sm ${conflicts.length > LIST_OPEN ? 'max-h-80 overflow-y-auto pr-1' : ''}`}
          data-branch-update-conflicts=""
        >
          {conflicts.map((file) => (
            <li key={file.path} className="flex min-w-0 items-center gap-2">
              <div className="grid min-w-0 flex-1">
                <button
                  type="button"
                  aria-current={opening.selected === file.path || undefined}
                  className={cn(
                    '-mx-2 min-w-0 cursor-pointer rounded-control-inline px-2 py-1 text-left hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-focus-ring pointer-coarse:min-h-11',
                    opening.selected === file.path && 'bg-surface-selected',
                  )}
                  onClick={() => opening.onOpen(file.path)}
                >
                  <FullPath path={file.path} />
                </button>
                {file.from ? (
                  // Wrapped, never cut: on touch there is no tooltip to read the rest.
                  <span className="text-content-muted [overflow-wrap:anywhere]">
                    {t('git.branchUpdate.renamedFrom', { path: file.from })}
                  </span>
                ) : null}
              </div>
              <KindBadge kind={file.kind} />
              <Icon
                name={settled(file) ? 'circle-check' : 'circle-alert'}
                size="sm"
                decorative={false}
                className={settled(file) ? 'text-status-success' : 'text-status-attention'}
                aria-label={
                  file.state === 'resolved'
                    ? t('git.branchUpdate.fileResolved')
                    : file.state === 'accepted'
                      ? t('git.branchUpdate.fileKept')
                      : file.state === 'open'
                        ? t('git.branchUpdate.fileMarked')
                        : t('git.branchUpdate.fileChoose')
                }
              />
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/**
 * The headline is its own status: N merge conflicts while none is resolved, "X of N unresolved"
 * part-way, "N conflicts resolved" when every file is. A file no marker can check (binary,
 * delete/modify, rename) is not counted resolved: Continue takes its working-tree version. Git
 * reporting conflicts without leaving one (rerere) says so instead.
 */
export function ConflictHeadline({ conflicts }: { readonly conflicts: readonly ConflictFile[] }) {
  const { t } = useTranslation();
  const open = conflicts.filter((file) => !settled(file)).length;
  const done = open === 0;
  const text =
    conflicts.length === 0
      ? t('git.branchUpdate.rerereTitle')
      : done
        ? t('git.branchUpdate.conflictsResolved', { count: conflicts.length })
        : open === conflicts.length
          ? t('git.branchUpdate.conflicts', { count: conflicts.length })
          : t('git.branchUpdate.conflictsUnresolved', { count: open, total: conflicts.length });

  return (
    <p
      className={`flex items-center gap-2 font-medium ${done && conflicts.length > 0 ? 'text-status-success' : 'text-status-attention'}`}
      data-branch-update-headline=""
    >
      <Icon name={done && conflicts.length > 0 ? 'circle-check' : 'triangle-alert'} size="sm" />
      {text}
    </p>
  );
}
