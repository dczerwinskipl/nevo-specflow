import type { ReactNode } from 'react';
import { Icon, cn, type IconGlyph } from '@nevo/ui';
import { useTranslation } from 'react-i18next';
import { TextAction } from '../../../../shared/actions';
import { useNow } from '../../../../shared/operations/panel/relativeTime';
import type { BranchCommit } from '../../branch-update/api';
import { StatusLetter } from '../../changes/list/fileParts';
import type { ListName } from '../address';
import type { PageFile } from '../model/model';
import { commitTime } from '../times';

export interface RowEntry {
  readonly selected: boolean;
  /** Absent for somebody who may not see the changes. */
  readonly onOpen: (() => void) | undefined;
}

const ROW =
  'flex min-h-7 min-w-0 items-center gap-2 py-1 text-left text-body-sm text-content-primary pointer-coarse:min-h-11 pointer-coarse:text-body-md';

/** One thing of a list: the whole row opens its changes. */
export function Row({
  selected,
  onOpen,
  children,
  ...marker
}: RowEntry & {
  readonly children: ReactNode;
  readonly 'data-pull-request'?: number;
  /** Tells rows of one name apart, when the focus returns to a list that was mounted again. */
  readonly 'data-focus-key'?: string;
  readonly 'data-opens-list'?: ListName;
}) {
  return !onOpen ? (
    <div className={ROW} {...marker}>
      {children}
    </div>
  ) : (
    <button
      type="button"
      aria-current={selected || undefined}
      className={cn(
        ROW,
        '-mx-2 w-[calc(100%+1rem)] cursor-pointer rounded-control-inline px-2 focus-visible:outline-2 focus-visible:outline-focus-ring',
        selected ? 'bg-surface-selected' : 'hover:bg-surface-hover',
      )}
      onClick={onOpen}
      {...marker}
    >
      {children}
      {/* On touch the row opens a screen of its own. */}
      <Icon
        name="chevron-right"
        size="sm"
        className="hidden shrink-0 text-content-muted pointer-coarse:block"
      />
    </button>
  );
}

/** Reads more of what is there: blue text, as every link; a row opens beside the list. */
export const More = ({
  children,
  list,
  onPress,
}: {
  readonly children: ReactNode;
  /** The list it opens in full, whose way back leads here. */
  readonly list?: ListName;
  readonly onPress: () => void;
}) => (
  <div
    data-opens-list={list}
    className="flex min-h-7 items-center text-body-sm pointer-coarse:min-h-11 pointer-coarse:text-body-md"
  >
    <TextAction onClick={onPress}>{children}</TextAction>
  </div>
);

/** Letters that always stay at the end of a shortened name: its ending and its extension. */
const TAIL = 14;

/** The one rule for a name that does not fit: it loses its middle. Sentences wrap instead. */
export function Name({ text, className }: { readonly text: string; readonly className?: string }) {
  if (text.length <= 2 * TAIL) {
    return <span className={cn('truncate', className)}>{text}</span>;
  }

  // A folder keeps its last part whole, when it is short enough.
  const last = text.length - text.lastIndexOf('/');
  const tail = text.includes('/') && last <= 2 * TAIL ? last : TAIL;

  return (
    <span className={cn('flex min-w-0 whitespace-pre', className)}>
      <span className="truncate">{text.slice(0, -tail)}</span>
      <span className="shrink-0">{text.slice(-tail)}</span>
    </span>
  );
}

/** "SlotPicker.tsx  src/booking": the name first, as Git clients list files. */
export function FileName({ path }: { readonly path: string }) {
  const at = path.lastIndexOf('/');
  const folder = path.slice(0, Math.max(at, 0));

  return (
    <span
      className="flex min-w-0 flex-1 items-baseline gap-2 pointer-coarse:grid pointer-coarse:gap-0"
      title={path}
    >
      <Name
        text={path.slice(at + 1)}
        className="max-w-[calc(100%-6.5rem)] shrink-0 pointer-coarse:max-w-full"
      />
      {/* Gives way first; a long name leaves it its last part. */}
      {folder ? <Name text={folder} className="min-w-0 text-body-sm text-content-muted" /> : null}
    </span>
  );
}

export function FileRow({
  file: { path, status },
  isInFolder = false,
  ...entry
}: RowEntry & {
  readonly file: PageFile;
  /** Under its folder's name, so without it in the row. */
  readonly isInFolder?: boolean;
}) {
  const name = path.slice(path.lastIndexOf('/') + 1);

  return (
    <Row {...entry} data-focus-key={path}>
      <span className={cn('flex h-[1lh] items-center', !isInFolder && 'pointer-coarse:self-start')}>
        {/* A file of a conflict that waits is one that both sides changed. */}
        <StatusLetter status={status === 'U' ? 'M' : status} />
      </span>
      {isInFolder ? (
        <span className="flex min-w-0 flex-1" title={path}>
          <Name text={name} className="min-w-0" />
        </span>
      ) : (
        <FileName path={path} />
      )}
    </Row>
  );
}

export function CommitRow({ commit, ...entry }: RowEntry & { readonly commit: BranchCommit }) {
  const { t, i18n } = useTranslation();
  const now = useNow();
  const facts = [
    commit.author.name,
    commitTime(commit.authoredAt, now, i18n.language),
    ...(commit.recordsOnly ? [t('git.page.recordsOnly')] : []),
  ];

  return (
    <Row {...entry} data-focus-key={commit.sha}>
      <span className="grid min-w-0 flex-1">
        <span className="line-clamp-2 wrap-anywhere" title={commit.subject}>
          {commit.subject}
        </span>
        <span className="text-body-sm text-content-muted">{facts.join(' · ')}</span>
      </span>
    </Row>
  );
}

/** What a row opens and, muted, how much of it there is; on touch one under the other, as files. */
export function LabelRow({
  icon,
  label,
  detail,
  list,
  ...entry
}: RowEntry & {
  readonly icon: IconGlyph;
  /** The list it opens in full. */
  readonly list?: ListName;
  readonly label: string;
  readonly detail?: string | undefined;
}) {
  return (
    <Row {...entry} {...(list ? { 'data-opens-list': list } : {})}>
      <span
        className={cn('flex h-[1lh] shrink-0 items-center', detail && 'pointer-coarse:self-start')}
      >
        <Icon name={icon} size="sm" className="text-content-muted" />
      </span>
      <span className="flex min-w-0 flex-1 items-baseline gap-2 pointer-coarse:grid pointer-coarse:gap-0">
        <span className="min-w-0">{label}</span>
        {detail ? <span className="shrink-0 text-body-sm text-content-muted">{detail}</span> : null}
      </span>
    </Row>
  );
}

/** A sentence of the page with its icon, in line with the rows' text. */
export function Said({
  icon,
  tone = 'text-content-muted',
  isInSection = false,
  children,
}: {
  readonly icon: IconGlyph;
  readonly tone?: string;
  /** In line with the icons of a section's rows, not with the branch's. */
  readonly isInSection?: boolean;
  readonly children: ReactNode;
}) {
  return (
    <p
      className={cn(
        'flex min-w-0 items-start gap-2 text-body-sm text-content-primary pointer-coarse:text-body-md',
      )}
    >
      <span
        className={cn(
          'flex h-[1lh] shrink-0 items-center justify-center',
          !isInSection && 'w-icon-md',
        )}
      >
        <Icon name={icon} size="sm" className={tone} />
      </span>
      <span className="min-w-0">{children}</span>
    </p>
  );
}
