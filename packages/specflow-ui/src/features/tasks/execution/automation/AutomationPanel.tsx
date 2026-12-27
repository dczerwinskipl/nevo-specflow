import { useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Button,
  Checkbox,
  CheckboxField,
  DrawerBody,
  DrawerContent,
  DrawerDescription,
  DrawerTitle,
  IconButton,
  InlineNote,
  Typography,
} from '@nevo/ui';
import type { Automation, AutomationTaskOption } from '@nevo/specflow-contracts/automation';
import { LoadingPresentation } from '../../../../app/loading/LoadingPresentation';
import { TextAction } from '../../../../shared/actions';
import { productIcons } from '../../../../shared/product-icons';
import { nowToneText } from '../now/NowRows';
import {
  choicesOf,
  choiceToSave,
  chosenIn,
  pausedByOwner,
  sharedReturnLimit,
  withTicks,
  type ChoiceEdit,
} from './automationModel';
import type { AutomationChange } from './useAutomation';
import type { AutomationTaskFacts } from './useAutomationTaskFacts';

export interface AutomationPanelProps {
  readonly automation: Automation;
  /** Which Tasks it could do; `failed` when they could not be read. */
  readonly options: readonly AutomationTaskOption[] | 'failed' | undefined;
  readonly onRetry: () => void;
  /** The revision of automation the options were read at. */
  readonly listedAt: number;
  /** The options are being read again. */
  readonly rereading: boolean;
  /** Tasks ticked and marked in addition to the choice: the ones the chosen Tasks need. */
  readonly missing: readonly string[];
  /** Where each Task stands, for its line. */
  readonly factsOf: (taskId: string) => AutomationTaskFacts | undefined;
  /** The state in words, while automation is on or paused. */
  readonly state?: string | undefined;
  /** An open decision request that may hold some of the Tasks. */
  readonly request?: { readonly title: string; readonly onOpen: () => void } | undefined;
  readonly busy: boolean;
  readonly failure?: string | undefined;
  /** The unfinished Git operation: it stands in place of what the Runtime refuses during it. */
  readonly gitOperation?: ReactNode;
  /** While a conflict is shown: the state that was read with it. */
  readonly seenInConflict?: Automation | undefined;
  readonly onChange: (change: AutomationChange, onDone?: (changed: Automation) => void) => void;
  readonly onOpenTask: (taskId: string) => void;
  readonly onClose: () => void;
}

/** One labelled part of the list; the steps of the Specification can become another one. */
function PanelSection({
  label,
  children,
}: {
  readonly label: string;
  readonly children: ReactNode;
}) {
  return (
    <fieldset className="m-0 grid min-w-0 gap-3 border-0 p-0">
      <Typography as="legend" variant="label-sm" className="pb-3 text-content-secondary">
        {label}
      </Typography>
      {children}
    </fieldset>
  );
}

/**
 * The panel that chooses what automation does, in the shape of the Commit panel (an overlay from the
 * right, full screen when narrow). Nothing is sent before the owner saves.
 */
export function AutomationPanel(props: AutomationPanelProps) {
  const { automation, options, onRetry, state, busy, seenInConflict, onChange, onClose } = props;
  const { t } = useTranslation();
  const titleRef = useRef<HTMLHeadingElement>(null);
  // The state the owner chose from, so a change made meanwhile is refused and not overwritten.
  const [basedOn, setBasedOn] = useState(automation.revision);
  const byOwner = pausedByOwner(automation);
  const limit = Array.isArray(options)
    ? sharedReturnLimit(choicesOf(options, automation.tasks).open)
    : undefined;

  return (
    <DrawerContent
      side="right"
      showClose={false}
      className="sm:w-full md:w-full lg:w-[32rem] xl:w-[35rem]"
      data-automation-panel=""
      onOpenAutoFocus={(event) => {
        event.preventDefault();
        titleRef.current?.focus();
      }}
    >
      <div className="grid shrink-0 gap-3 border-b border-divider px-5 pt-4 pb-3">
        <div className="flex min-w-0 items-center gap-2">
          <span className="contents lg:hidden">
            <IconButton
              icon="arrow-right"
              size="sm"
              variant="ghost"
              aria-label={t('automation.panel.back')}
              className="-ms-1.5 rotate-180"
              onClick={onClose}
            />
          </span>
          <DrawerTitle
            ref={titleRef}
            tabIndex={-1}
            className="min-w-0 flex-1 truncate outline-none"
          >
            {t('automation.panel.title')}
          </DrawerTitle>
          <span className="hidden lg:contents">
            <IconButton
              icon="close"
              size="sm"
              variant="ghost"
              aria-label={t('common.close')}
              onClick={onClose}
            />
          </span>
        </div>
        {state ? (
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-body-sm text-content-primary">
            {state}
            {automation.state === 'on' || (byOwner && !props.gitOperation) ? (
              <TextAction
                disabled={busy}
                onClick={() =>
                  onChange(
                    {
                      state: byOwner ? 'on' : 'paused',
                      tasks: automation.tasks,
                      basedOn: automation.revision,
                    },
                    // A change of somebody else in between stays one the owner has not seen.
                    ({ revision }) =>
                      setBasedOn((before) => {
                        const seen = seenInConflict?.revision ?? before;

                        return seen === automation.revision ? revision : seen;
                      }),
                  )
                }
              >
                {t(byOwner ? 'automation.action.resume' : 'automation.action.pause')}
              </TextAction>
            ) : null}
          </p>
        ) : null}
        <DrawerDescription className="mt-0">
          {limit === undefined
            ? t('automation.panel.introduction')
            : t('automation.panel.introductionLimit', { count: limit })}
        </DrawerDescription>
      </div>
      {Array.isArray(options) ? (
        <AutomationChoice {...props} options={options} basedOn={basedOn} onBasedOn={setBasedOn} />
      ) : (
        <DrawerBody className="px-5 py-4">
          {options === 'failed' ? (
            <InlineNote
              tone="attention"
              role="alert"
              title={t('automation.panel.unreadable')}
              actions={
                <Button variant="secondary" size="sm" className="mt-1" onClick={onRetry}>
                  {t('common.retry')}
                </Button>
              }
            />
          ) : (
            <LoadingPresentation shape="list" label={t('automation.panel.loading')} />
          )}
        </DrawerBody>
      )}
    </DrawerContent>
  );
}

/** Mounted once the Tasks are read, so the choice starts from them. */
function AutomationChoice({
  automation,
  options,
  onRetry,
  listedAt,
  rereading,
  missing,
  factsOf,
  request,
  busy,
  failure,
  gitOperation,
  seenInConflict,
  onChange,
  onOpenTask,
  onClose,
  basedOn,
  onBasedOn,
}: AutomationPanelProps & {
  readonly options: readonly AutomationTaskOption[];
  readonly basedOn: number;
  readonly onBasedOn: (revision: number) => void;
}) {
  const { t } = useTranslation();
  const { open, notYet } = choicesOf(options, automation.tasks);
  const titles = new Map(options.map(({ taskId, title }) => [taskId, title ?? taskId]));
  const titleOf = (taskId: string) => titles.get(taskId) ?? taskId;
  const canChoose = new Set(open.map(({ taskId }) => taskId));
  const [edit, setEdit] = useState<ChoiceEdit & { readonly seen?: number }>(() => ({
    ...withTicks({ base: automation.tasks, added: [], removed: [] }, missing, true),
    seen: automation.revision,
  }));
  if (seenInConflict && seenInConflict.revision !== edit.seen) {
    // The owner's changes go on top of the other person's, for the owner to check and save.
    setEdit({ ...edit, base: seenInConflict.tasks, seen: seenInConflict.revision });
  }

  // A chosen Task that an older list does not name is not dropped: the list has to be read first. One
  // that a list as new as the choice does not name was closed or removed.
  const listBehind = listedAt < (edit.seen ?? 0) && edit.base.some((taskId) => !titles.has(taskId));
  // A Task that closed under the open panel is not in the list any more.
  const chosen = new Set([...chosenIn(edit)].filter((taskId) => canChoose.has(taskId)));
  const [noneChosen, setNoneChosen] = useState(false);
  const changesOn = automation.state === 'on' || pausedByOwner(automation);
  const all = open.length > 0 && chosen.size === open.length;

  const tick = (taskIds: readonly string[], on: boolean) => {
    setNoneChosen(false);
    setEdit((before) => ({ ...before, ...withTicks(before, taskIds, on) }));
  };

  const toggle = (taskId: string, on: boolean) => tick([taskId], on);

  const save = () => {
    if (chosen.size === 0) {
      setNoneChosen(true);

      return;
    }

    // After a conflict the choice stands on the change that was read with it, and on no later one.
    const basis = seenInConflict?.revision ?? basedOn;
    onBasedOn(basis);
    onChange(
      {
        state: automation.state === 'paused' && changesOn ? 'paused' : 'on',
        tasks: choiceToSave(automation, options, chosen),
        basedOn: basis,
      },
      onClose,
    );
  };

  const lineOf = (task: AutomationTaskOption): ReactNode => {
    const { taskId, waitsFor } = task;
    const facts = factsOf(taskId);
    const outside = chosen.has(taskId) ? waitsFor.find((id) => !chosen.has(id)) : undefined;
    if (outside !== undefined) {
      return (
        <>
          <span className={nowToneText.attention}>
            {t('automation.panel.needsNotChosen', { task: titleOf(outside) })}
          </span>
          {canChoose.has(outside) ? (
            <>
              {' '}
              <TextAction onClick={() => toggle(outside, true)}>
                {t('automation.panel.chooseToo')}
              </TextAction>
            </>
          ) : null}
        </>
      );
    }

    if (
      automation.state === 'on' &&
      facts?.agentWorks &&
      automation.tasks.includes(taskId) &&
      !chosen.has(taskId)
    ) {
      return t('automation.panel.workingLeft');
    }

    if (chosen.has(taskId) && facts?.cannotStart) {
      return (
        <>
          <span className={nowToneText.attention}>{t('automation.panel.cannotStart')}</span>
          {' · '}
          <TextAction onClick={() => onOpenTask(taskId)}>
            {t('automation.action.openTask')}
          </TextAction>
        </>
      );
    }

    return [
      missing.includes(taskId) ? t('automation.panel.needed') : undefined,
      ...(task.unavailable
        ? [t(`automation.panel.unavailable.${task.unavailable}`)]
        : waitsFor.length > 0
          ? [t('automation.panel.after', { tasks: waitsFor.map(titleOf).join(', ') })]
          : [facts?.step, facts?.state]),
    ]
      .filter(Boolean)
      .join(' · ');
  };

  const status =
    listBehind && !rereading ? (
      <InlineNote
        tone="danger"
        role="alert"
        actions={<TextAction onClick={onRetry}>{t('common.retry')}</TextAction>}
      >
        {t('automation.panel.listBehind')}
      </InlineNote>
    ) : noneChosen || failure ? (
      <InlineNote tone="danger" role="alert">
        {noneChosen ? t('automation.panel.noneChosen') : failure}
      </InlineNote>
    ) : request ? (
      <InlineNote
        tone="attention"
        icon={productIcons.decisionRequest}
        actions={
          <TextAction onClick={request.onOpen}>{t('automation.panel.openRequest')}</TextAction>
        }
      >
        {t('automation.panel.request', { title: request.title })}
      </InlineNote>
    ) : undefined;

  return (
    <>
      {/* Above the scrolling list, so it stays in view. */}
      {open.length > 0 && status ? <div className="shrink-0 px-5 pt-4">{status}</div> : null}
      <DrawerBody className="grid content-start gap-6 px-5 py-4 [overflow-wrap:anywhere]">
        <PanelSection label={t('automation.panel.tasks')}>
          {open.length > 0 ? (
            <div className="flex items-center justify-between gap-3 text-body-sm">
              <label className="flex items-center gap-2.5 text-content-primary">
                <Checkbox
                  checked={all}
                  indeterminate={!all && chosen.size > 0}
                  onCheckedChange={() => tick([...canChoose], !all)}
                />
                {t('automation.panel.selectAll')}
              </label>
              <span className="text-content-muted">
                {changesOn && automation.progress.completed > 0
                  ? t('automation.panel.countOn', {
                      chosen: chosen.size,
                      done: automation.progress.completed,
                    })
                  : t('automation.panel.count', { chosen: chosen.size, total: open.length })}
              </span>
            </div>
          ) : (
            <Typography as="p" variant="body-sm" className="text-content-secondary">
              {t('automation.panel.nothing')}
            </Typography>
          )}
          {open.map((task) => (
            <CheckboxField
              key={task.taskId}
              label={titleOf(task.taskId)}
              description={lineOf(task)}
              checked={chosen.has(task.taskId)}
              onCheckedChange={(checked) => toggle(task.taskId, checked === true)}
            />
          ))}
        </PanelSection>
        {notYet.length > 0 ? (
          <PanelSection label={t('automation.panel.notYet')}>
            {notYet.map(({ taskId, unavailable }) => (
              <CheckboxField
                key={taskId}
                label={titleOf(taskId)}
                disabled
                checked={false}
                description={
                  <>
                    {t(`automation.panel.unavailable.${unavailable ?? 'draft'}`)}
                    {' · '}
                    <TextAction onClick={() => onOpenTask(taskId)}>
                      {t('automation.action.openTask')}
                    </TextAction>
                  </>
                }
              />
            ))}
          </PanelSection>
        ) : null}
      </DrawerBody>
      {open.length > 0 ? (
        <div className="grid shrink-0 gap-3 border-t border-divider px-5 py-4 pb-[calc(1rem+env(safe-area-inset-bottom))]">
          <div className="flex flex-wrap items-center justify-end gap-2">
            {/* A full-screen panel has Back; Cancel beside it would be the same action twice. */}
            <span className="hidden lg:contents">
              <Button variant="ghost" onClick={onClose}>
                {t('automation.panel.cancel')}
              </Button>
            </span>
            {gitOperation ?? (
              <Button
                className="max-lg:w-full"
                // A disabled action is never the panel's primary.
                variant={listBehind ? 'secondary' : 'primary'}
                aria-busy={busy || (listBehind && rereading)}
                disabled={busy || listBehind}
                onClick={save}
              >
                {t(changesOn ? 'automation.panel.save' : 'automation.panel.switchOn')}
              </Button>
            )}
          </div>
        </div>
      ) : null}
    </>
  );
}
