import type { ReactNode } from 'react';
import { Icon, Spinner, cn, type IconGlyph } from '@nevo/ui';
import { useTranslation } from 'react-i18next';
import { TextAction } from '../../../../shared/actions';
import { useNow } from '../../../../shared/operations/panel/relativeTime';
import type { BranchCommit } from '../../branch-update/api';
import type { ListName } from '../address';
import { commitTime } from '../times';

export interface RowEntry {
  readonly selected: boolean;
  /** Absent for somebody who may not see the changes. */
  readonly onOpen: (() => void) | undefined;
}

const ROW =
  'flex min-h-7 min-w-0 items-center gap-2 py-1 text-left text-body-sm text-content-primary pointer-coarse:min-h-11 pointer-coarse:text-body-md';

/** A row that opens something beside the list: its background reaches 8 px past the text on each side. */
export const openingRowClassName = (selected: boolean) =>
  cn(
    '-mx-2 w-[calc(100%+1rem)] cursor-pointer rounded-control-inline px-2 focus-visible:outline-2 focus-visible:outline-focus-ring',
    selected ? 'bg-surface-selected' : 'hover:bg-surface-hover',
  );

/** One thing of a list that is no file (`FileRow`): the whole row opens its changes. */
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
      className={cn(ROW, openingRowClassName(selected))}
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
  /** `busy`: something runs, and nothing is asked of anybody. */
  readonly icon: IconGlyph | 'busy';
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
        {icon === 'busy' ? (
          <Spinner size="sm" className={tone} />
        ) : (
          <Icon name={icon} size="sm" className={tone} />
        )}
      </span>
      <span className="min-w-0">{children}</span>
    </p>
  );
}
