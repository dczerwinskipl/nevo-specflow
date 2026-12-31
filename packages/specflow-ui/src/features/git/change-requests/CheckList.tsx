import { useState } from 'react';
import { Icon, cn } from '@nevo/ui';
import type { ChangeRequestCheck } from '@nevo/specflow-contracts/specs';
import { useTranslation } from 'react-i18next';
import { useMessage } from '../../../i18n/message';
import { More, openingRowClassName } from '../repository/sections/Row';
import { Section } from '../repository/sections/Section';
import { checkGroups, rowOf, type CheckGroup, type CheckRow } from './checkRows';
import { checkIcon, checkStateText, checkTimeText, type ChecksRead } from './checkTexts';
import { placeOf } from './failureNote';
import { FEWER_CHECKS, checksTitle, moreChecksText } from './pageTexts';
import { CiStateIcon } from './stateIcons';

/** The check whose details are open, by `checkKey`. */
export interface CheckChoice {
  readonly selected: string | undefined;
  readonly onPress: (key: string) => void;
}

/** What broke, in two lines, and where: enough to tell whether it is worth opening. */
function FirstError({ check: { notes } }: { readonly check: ChangeRequestCheck }) {
  const [note] = notes ?? [];
  if (!note) {
    return null;
  }

  const place = placeOf(note);

  return (
    <span className="grid min-w-0 pb-0.5 pl-5.5 text-body-sm">
      <span
        lang="en"
        className="line-clamp-2 min-w-0 font-mono whitespace-pre-line [overflow-wrap:anywhere]"
      >
        {note.message}
      </span>
      {place ? (
        <span className="line-clamp-2 min-w-0 text-content-secondary [overflow-wrap:anywhere]">
          {place}
        </span>
      ) : null}
    </span>
  );
}

function Row({
  row,
  read,
  hasWorkflows,
  choice: { selected, onPress },
}: {
  readonly row: CheckRow;
  readonly read: ChecksRead;
  /** The column is there for the whole list. */
  readonly hasWorkflows: boolean;
  readonly choice: CheckChoice;
}) {
  const { i18n } = useTranslation();
  const say = useMessage();
  const { check, key, isNameShared } = row;
  const { name, state, group } = check;
  const isSelected = selected === key;
  const stateText = say(checkStateText(check));
  const time = checkTimeText(check, read, i18n.language);
  // The icon says these to the eye.
  const isIconEnough = state === 'passed' || state === 'failed' || state === 'running';

  return (
    <li data-check-state={state}>
      <button
        type="button"
        aria-current={isSelected || undefined}
        className={cn(
          'grid min-h-9 min-w-0 content-center gap-0.5 py-1.5 text-left text-body-sm text-content-primary pointer-coarse:min-h-11 pointer-coarse:text-body-md',
          openingRowClassName(isSelected),
        )}
        data-check-key={key}
        onClick={() => onPress(key)}
      >
        <span
          className={cn(
            'flex min-w-0 items-start',
            hasWorkflows
              ? '@[50rem]/ci:grid @[50rem]/ci:grid-cols-[calc(42%+2.5rem)_12.5rem_minmax(0,1fr)_auto]'
              : '@[50rem]/ci:grid @[50rem]/ci:grid-cols-[calc(42%+2.5rem)_minmax(0,1fr)_auto]',
          )}
        >
          <span className="flex min-w-0 flex-1 items-start gap-2 pr-4">
            <span className="flex h-[1lh] shrink-0 items-center">
              <CiStateIcon state={checkIcon(row, read)} />
            </span>
            <span className="min-w-0 [overflow-wrap:anywhere]">
              {name}
              {isNameShared && group ? (
                <span className="text-content-secondary @[50rem]/ci:hidden"> · {group}</span>
              ) : null}
              {isIconEnough ? <span className="sr-only">, {stateText}</span> : null}
            </span>
          </span>
          {hasWorkflows ? (
            <span className="hidden min-w-0 pr-4 text-content-secondary [overflow-wrap:anywhere] @[50rem]/ci:block">
              {group}
            </span>
          ) : null}
          <span className="shrink-0 text-content-secondary">
            {isIconEnough ? time && say(time) : stateText}
          </span>
          <span className="ml-2 flex h-[1lh] shrink-0 items-center">
            <Icon name="chevron-right" size="sm" className="text-content-muted" />
          </span>
        </span>
        {state === 'failed' || state === 'cancelled' ? <FirstError check={check} /> : null}
      </button>
    </li>
  );
}

function Group({
  group: { id, rows, shown },
  ...row
}: {
  readonly group: CheckGroup;
  readonly read: ChecksRead;
  readonly hasWorkflows: boolean;
  readonly choice: CheckChoice;
}) {
  const say = useMessage();
  const [isOpen, setOpen] = useState(false);
  const hidden = rows.slice(shown);
  // The chosen one is there, also when the address names it.
  if (!isOpen && hidden.some(({ key }) => key === row.choice.selected)) {
    setOpen(true);
  }

  return (
    <Section marker={`checks-${id}`} title={say(checksTitle(id))}>
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)]">
        <ul
          className="min-w-0 divide-y divide-divider border-t border-divider"
          data-check-list={id}
        >
          {(isOpen ? rows : rows.slice(0, shown)).map((one) => (
            <Row key={one.check.id} row={one} {...row} />
          ))}
        </ul>
        {hidden.length > 0 ? (
          <div className="border-t border-divider pt-1">
            <More onPress={() => setOpen(!isOpen)}>
              {say(
                isOpen
                  ? FEWER_CHECKS
                  : moreChecksText(
                      hidden.length,
                      hidden.every(({ check }) => check.state === 'passed'),
                    ),
              )}
            </More>
          </div>
        ) : null}
      </div>
    </Section>
  );
}

/** Every check in the full width: what a merge needs first, and in each group what broke. */
export function CheckList({
  checks,
  read,
  choice,
}: {
  readonly checks: readonly ChangeRequestCheck[];
  readonly read: ChecksRead;
  readonly choice: CheckChoice;
}) {
  const hasWorkflows = checks.some(({ group }) => group !== undefined);
  const groups = checkGroups(checks);
  const selected = rowOf(groups, choice.selected)?.key;
  const ofRow = {
    selected,
    onPress: (key: string) =>
      choice.onPress(key === selected && choice.selected !== undefined ? choice.selected : key),
  };

  return groups.map((group) => (
    <Group key={group.id} group={group} read={read} hasWorkflows={hasWorkflows} choice={ofRow} />
  ));
}
