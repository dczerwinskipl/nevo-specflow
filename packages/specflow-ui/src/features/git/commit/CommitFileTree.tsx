import { useId, type CSSProperties, type ReactNode } from 'react';
import type { CheckoutFile } from '@nevo/specflow-contracts/documents';
import { Checkbox, Icon, cn } from '@nevo/ui';
import { useTranslation } from 'react-i18next';
import { productIcons } from '../../../shared/product-icons';
import { filesUnder, nameOf, selectionOf, type CommitFolder } from './commitTree';

/** The status letter's tone: subtle semantic colours (added, modified, removed, renamed, conflict). */
const STATUS_TONE: Record<CheckoutFile['status'], string> = {
  A: 'text-status-success',
  M: 'text-status-attention',
  D: 'text-status-danger',
  R: 'text-status-info',
  U: 'text-status-danger',
};

/** One nesting level's indent: a chevron slot and a gap, so a child's chevron sits under its parent's checkbox. */
const INDENT_REM = 1.75;

const indent = (depth: number): CSSProperties => ({
  paddingInlineStart: `${depth * INDENT_REM}rem`,
});

/**
 * One row of the commit tree, the same columns at every level: chevron slot (a file keeps it
 * empty), checkbox, icon, name (one line, the full path in its tooltip) and, for a file, its status
 * letter. The name is the checkbox's label.
 */
function Row({
  depth,
  chevron,
  checkbox,
  icon,
  name,
  title,
  trailing,
}: {
  readonly depth: number;
  readonly chevron: ReactNode;
  readonly checkbox: (id: string) => ReactNode;
  readonly icon: ReactNode;
  readonly name: string;
  readonly title: string;
  readonly trailing?: ReactNode;
}) {
  const id = useId();

  return (
    <div className="flex min-h-9 min-w-0 items-center gap-2 pe-2" style={indent(depth)}>
      <span className="flex size-6 shrink-0 items-center justify-center">{chevron}</span>
      {checkbox(id)}
      <label
        htmlFor={id}
        title={title}
        className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-body-md text-content-primary"
      >
        <span className="flex shrink-0 text-content-muted">{icon}</span>
        <span className="min-w-0 truncate">{name}</span>
      </label>
      {trailing}
    </div>
  );
}

/**
 * The uncommitted files as a tree (owner review 2026-12-01): folders first, every level aligned the
 * same way, a folder's checkbox all, none or partly chosen (indeterminate), files saved together
 * chosen together, a locked file disabled with its reason.
 */
export function CommitFileTree({
  tree,
  expanded,
  chosen,
  busy,
  onToggleFolder,
  onToggleFiles,
}: {
  readonly tree: CommitFolder;
  readonly expanded: ReadonlySet<string>;
  readonly chosen: ReadonlySet<string>;
  readonly busy: boolean;
  readonly onToggleFolder: (path: string) => void;
  readonly onToggleFiles: (files: readonly CheckoutFile[]) => void;
}) {
  const { t } = useTranslation();

  const level = (folder: CommitFolder, depth: number): ReactNode => (
    <>
      {folder.folders.map((child) => {
        const open = expanded.has(child.path);
        const under = filesUnder(child);
        const selection = selectionOf(under, chosen);

        return (
          <li key={child.path} className="min-w-0">
            <Row
              depth={depth}
              chevron={
                <button
                  type="button"
                  aria-expanded={open}
                  aria-label={child.name}
                  className="flex size-6 items-center justify-center rounded-control text-content-muted hover:bg-surface-hover hover:text-content-primary"
                  onClick={() => onToggleFolder(child.path)}
                >
                  <Icon name={open ? 'chevron-down' : 'chevron-right'} size="sm" />
                </button>
              }
              checkbox={(id) => (
                <Checkbox
                  id={id}
                  aria-label={t('git.commit.folder', { name: child.name })}
                  checked={selection === true}
                  indeterminate={selection === 'indeterminate'}
                  disabled={busy || under.every((file) => file.locked)}
                  onCheckedChange={() => onToggleFiles(under)}
                />
              )}
              icon={<Icon name="folder" size="sm" />}
              name={child.name}
              title={child.path}
            />
            {open ? (
              <ul className="m-0 grid min-w-0 list-none p-0">{level(child, depth + 1)}</ul>
            ) : null}
          </li>
        );
      })}
      {folder.files.map((file) => (
        <li key={file.path} className="min-w-0">
          <Row
            depth={depth}
            chevron={null}
            checkbox={(id) => (
              <Checkbox
                id={id}
                aria-label={t('git.commit.file', { path: file.path })}
                checked={chosen.has(file.path)}
                disabled={busy || file.locked !== undefined}
                onCheckedChange={() => onToggleFiles([file])}
              />
            )}
            icon={<productIcons.document.item aria-hidden="true" className="size-4" />}
            name={nameOf(file.path)}
            title={file.locked ? `${file.path} · ${t('git.commit.locked')}` : file.path}
            trailing={
              <span className="flex shrink-0 items-center gap-2 text-body-sm">
                {file.locked ? (
                  <span className="text-content-muted">{t('git.commit.locked')}</span>
                ) : null}
                <span className={cn('w-3 text-center font-medium', STATUS_TONE[file.status])}>
                  {file.status}
                </span>
              </span>
            }
          />
        </li>
      ))}
    </>
  );

  return <ul className="m-0 grid min-w-0 list-none p-0">{level(tree, 0)}</ul>;
}
