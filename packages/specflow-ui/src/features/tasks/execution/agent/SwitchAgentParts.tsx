import { Collapsible, InlineNote, Typography } from '@nevo/ui';
import type { ReactNode } from 'react';
import type { AgentInterruptCheck, WorkSecureOption } from '@nevo/specflow-contracts/workflow';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';

import { productIcons } from '../../../../shared/product-icons';
import { workflowRefusalOf } from '../refusal';
import { WorkflowRefusalAlert } from '../WorkflowRefusalAlert';
import { CheckAgainButton } from './CheckAgainButton';
import {
  interruptUnavailableHint,
  type InterruptCommit,
  type SecureDisposition,
  type SwitchFrom,
} from './switchAgent';

type InterruptOption = AgentInterruptCheck['interrupt'];

/**
 * What Switch agent… does to attempt A's work, before the picker (mock 31): its changed files are
 * committed as work in progress (unfinished, not verified, A stays the author), stashed or
 * discarded, or there is nothing to commit. Commit wording is never used for an attempt without
 * work. `details` (View files) sits inside the note, under its consequence line.
 */
export function SwitchConsequence({
  option,
  attempt,
  agent,
  secure,
  details,
  plain = false,
}: {
  readonly option: Extract<InterruptOption, { kind: 'available' }>;
  readonly attempt: number;
  readonly agent: string;
  /** The dialog shows another status: this is a fact under it, without an icon. */
  readonly plain?: boolean;
  /** Switch agent, set work aside… / discard work… (ADR 0037): A's files are set back, recoverable. */
  readonly secure?: SecureDisposition | undefined;
  readonly details?: ReactNode;
}) {
  const { t } = useTranslation();
  const withWork = option.work === 'commit';
  if (secure !== undefined && withWork) {
    const count = option.secure?.kind === 'available' ? option.secure.count : option.count;
    const setAside = secure === 'set-aside';

    return (
      <InlineNote
        tone={setAside ? 'info' : 'attention'}
        icon={plain ? null : setAside ? 'archive' : 'trash'}
        title={
          setAside
            ? t('switchAgent.dialog.consequenceSetAside', { count })
            : t('switchAgent.dialog.consequenceDiscard', { count })
        }
        details={details}
      >
        {setAside
          ? t('switchAgent.dialog.consequenceSetAsideBody')
          : t('switchAgent.dialog.consequenceDiscardBody')}
      </InlineNote>
    );
  }

  return (
    <InlineNote
      tone="info"
      icon={plain ? null : productIcons.commit}
      title={
        withWork
          ? t('switchAgent.dialog.consequenceWork', { count: option.count })
          : t('switchAgent.dialog.consequenceNone', { attempt })
      }
      details={details}
    >
      {withWork ? t('switchAgent.dialog.consequenceWorkBody', { agent }) : null}
    </InlineNote>
  );
}

const SHOWN_FILES = 50;

/** The files a refusal names, on request. */
function RefusedFiles({ paths }: { readonly paths: readonly string[] }) {
  const { t } = useTranslation();
  if (paths.length === 0) {
    return null;
  }

  return (
    <Collapsible density="inline" className="text-body-sm">
      <Collapsible.Trigger>
        {t('switchAgent.dialog.detailsSummary', {
          parts: t('switchAgent.dialog.detailsFiles', { count: paths.length }),
        })}
      </Collapsible.Trigger>
      <Collapsible.Content>
        <ul className="grid gap-0.5 pt-1 font-mono text-body-sm text-content-secondary">
          {paths.slice(0, SHOWN_FILES).map((path) => (
            <li key={path} className="break-all">
              {path}
            </li>
          ))}
        </ul>
      </Collapsible.Content>
    </Collapsible>
  );
}

/**
 * The collapsed details of a switch (View files): the files committed, stashed or discarded (the
 * check lists up to 50) and the notes attempt A resolved, which stay resolved and are marked in
 * Notes. The files are headed only beside the notes.
 */
export function SwitchDetails({
  option,
  notes,
  secure,
}: {
  readonly option: Extract<InterruptOption, { kind: 'available' }>;
  readonly notes: readonly string[];
  readonly secure?: SecureDisposition | undefined;
}) {
  const { t } = useTranslation();
  // A set-aside or discard sets back only the agent's own files (the check lists them); SpecFlow's
  // documents are committed in any case, so they are never listed as set aside or discarded.
  const listed =
    option.work !== 'commit'
      ? undefined
      : secure !== undefined
        ? option.secure?.kind === 'available'
          ? { paths: option.secure.paths, count: option.secure.count }
          : undefined
        : { paths: option.paths, count: option.count };
  const files = listed?.paths ?? [];
  if (files.length === 0 && notes.length === 0) {
    return null;
  }

  const parts = [
    ...(listed !== undefined
      ? [t('switchAgent.dialog.detailsFiles', { count: listed.count })]
      : []),
    ...(notes.length > 0 ? [t('switchAgent.dialog.detailsNotes', { count: notes.length })] : []),
  ].join(' · ');
  const more = listed !== undefined ? listed.count - Math.min(files.length, SHOWN_FILES) : 0;

  return (
    <Collapsible density="inline" className="text-body-sm">
      <Collapsible.Trigger>{t('switchAgent.dialog.detailsSummary', { parts })}</Collapsible.Trigger>
      <Collapsible.Content>
        <div className="grid gap-4 pt-1">
          {files.length > 0 ? (
            <section className="grid gap-1">
              {notes.length > 0 ? (
                <Typography as="p" variant="label-sm">
                  {secure === 'set-aside'
                    ? t('switchAgent.dialog.filesHeadingSetAside')
                    : secure === 'discard'
                      ? t('switchAgent.dialog.filesHeadingDiscard')
                      : t('switchAgent.dialog.filesHeading')}
                </Typography>
              ) : null}
              <ul className="grid gap-0.5 font-mono text-body-sm text-content-secondary">
                {files.slice(0, SHOWN_FILES).map((path) => (
                  <li key={path} className="break-all">
                    {path}
                  </li>
                ))}
              </ul>
              {more > 0 ? (
                <p className="text-content-secondary">
                  {t('switchAgent.dialog.filesMore', { count: more })}
                </p>
              ) : null}
            </section>
          ) : null}
          {notes.length > 0 ? (
            <section className="grid gap-1">
              <Typography as="p" variant="label-sm">
                {t('switchAgent.dialog.notesHeading')}
              </Typography>
              <ul className="list-disc grid gap-0.5 pl-5 text-content-secondary">
                {notes.map((title, index) => (
                  <li key={`${index}-${title}`}>{title}</li>
                ))}
              </ul>
              <p className="text-content-secondary">{t('switchAgent.dialog.notesBody')}</p>
            </section>
          ) : null}
        </div>
      </Collapsible.Content>
    </Collapsible>
  );
}

/** Why A's work cannot be set aside or discarded now, from the interrupt's check; `undefined`: it can. */
export function secureRefusalOf(
  option: InterruptOption | undefined,
): Extract<WorkSecureOption, { kind: 'unavailable' }> | undefined {
  if (option?.kind !== 'available') {
    return undefined;
  }

  if (option.work !== 'commit') {
    return { kind: 'unavailable', code: 'WORKFLOW_WORK_NOT_FOUND', message: '' };
  }

  return option.secure?.kind === 'unavailable' ? option.secure : undefined;
}

/**
 * Switch agent, set work aside… / discard work… that cannot run: A left nothing to secure, or a
 * file of its work cannot be secured exactly (named). Nothing was sent; Switch agent… still commits
 * the work.
 */
export function SwitchSecureRefusal({
  secure,
  attempt,
  refusal,
  checking,
  onCheckAgain,
}: {
  readonly secure: SecureDisposition;
  readonly attempt: number;
  readonly refusal: Extract<WorkSecureOption, { kind: 'unavailable' }>;
  readonly checking: boolean;
  readonly onCheckAgain: () => void;
}) {
  const { t } = useTranslation();

  return (
    <InlineNote
      role="alert"
      tone="attention"
      title={
        secure === 'set-aside'
          ? t('switchAgent.dialog.setAsideUnavailableTitle')
          : t('switchAgent.dialog.discardUnavailableTitle')
      }
      actions={<CheckAgainButton checking={checking} onCheckAgain={onCheckAgain} />}
      details={<RefusedFiles paths={refusal.paths ?? []} />}
    >
      {secureUnavailableText(t, refusal, attempt, secure)}
    </InlineNote>
  );
}

/** Why work cannot be set aside or discarded, by the refusal's code (ADR 0037), short. */
export function secureUnavailableText(
  t: TFunction,
  refusal: Pick<Extract<WorkSecureOption, { kind: 'unavailable' }>, 'code' | 'paths'>,
  attempt: number,
  secure: SecureDisposition,
): string {
  const setAside = secure === 'set-aside';
  switch (refusal.code) {
    // Only SpecFlow's documents changed: they are committed in any case.
    case 'WORKFLOW_WORK_NOT_FOUND':
    case 'WORKFLOW_INPUT_INVALID':
      return setAside
        ? t('workflowExecution.work.setAsideUnavailable.none', { attempt })
        : t('workflowExecution.work.discardUnavailable.none', { attempt });
    // Named files Git cannot secure exactly; without paths, Git is off for the project.
    case 'WORKFLOW_WORK_UNSUPPORTED':
      return (refusal.paths ?? []).length > 0
        ? t('workflowExecution.work.discardUnavailable.unsupported')
        : setAside
          ? t('workflowExecution.work.setAsideUnavailable.git')
          : t('workflowExecution.work.discardUnavailable.git');
    default:
      return setAside
        ? t('workflowExecution.work.setAsideUnavailable.other', { code: refusal.code })
        : t('workflowExecution.work.discardUnavailable.other', { code: refusal.code });
  }
}

/**
 * Why attempt A cannot be switched: the check's unavailable answer (short reason by code), or a
 * refused interrupt (its work changed, A moved on, or any other refusal by its code). Check again
 * reads the interrupt once more.
 */
export function SwitchInterruptRefusal({
  attempt,
  unavailable,
  error,
  checking,
  onCheckAgain,
}: {
  readonly attempt: number;
  readonly unavailable?: Extract<InterruptOption, { kind: 'unavailable' }> | undefined;
  readonly error?: unknown;
  readonly checking: boolean;
  readonly onCheckAgain: () => void;
}) {
  const { t } = useTranslation();
  const code = error === undefined ? undefined : workflowRefusalOf(error).code;
  const checkAgain = <CheckAgainButton checking={checking} onCheckAgain={onCheckAgain} />;

  if (unavailable) {
    return (
      <InlineNote
        role="alert"
        tone="attention"
        title={t('switchAgent.dialog.unavailableTitle', { attempt })}
        actions={checkAgain}
        details={<RefusedFiles paths={unavailable.paths ?? []} />}
      >
        {unavailable.code === 'WORKFLOW_INTERRUPT_WORK_CHANGED'
          ? t('switchAgent.dialog.workChangedBody', { attempt })
          : unavailable.reason
            ? interruptUnavailableHint(t, unavailable.reason)
            : t('switchAgent.dialog.attemptChangedBody')}
      </InlineNote>
    );
  }

  if (code === 'WORKFLOW_INTERRUPT_WORK_CHANGED') {
    return (
      <InlineNote
        role="alert"
        tone="attention"
        title={t('switchAgent.dialog.workChangedTitle', { attempt })}
        actions={checkAgain}
      >
        {t('switchAgent.dialog.workChangedBody', { attempt })}
      </InlineNote>
    );
  }

  if (code === 'WORKFLOW_CONFIRMATION_CHANGED' || code === 'WORKFLOW_ATTEMPT_INTERRUPTED') {
    return (
      <InlineNote
        role="alert"
        tone="attention"
        title={t('switchAgent.dialog.attemptChangedTitle', { attempt })}
        actions={checkAgain}
      >
        {t('switchAgent.dialog.attemptChangedBody')}
      </InlineNote>
    );
  }

  // Any other refusal, or an answer that was lost (the interrupt may have run): read the attempt
  // again with Check again; the interrupt is never sent blindly a second time.
  return <WorkflowRefusalAlert inDialog error={error} actions={checkAgain} />;
}

/**
 * The state of a Switch agent… above the picker: reading A's work, a check that failed or answers
 * unavailable, a refused interrupt, Cancel locked while A ends, and a start that failed once A's work
 * was secured (the step waits, ready to continue).
 */
export function SwitchState({
  switchFrom,
  check,
  interruptError,
  interrupted,
  securing,
  startFailed,
  commit,
  onCheckAgain,
}: {
  readonly switchFrom: SwitchFrom;
  readonly check: {
    readonly data?: AgentInterruptCheck | undefined;
    readonly isPending: boolean;
    readonly isError: boolean;
    readonly isFetching: boolean;
  };
  readonly interruptError: unknown;
  readonly interrupted: boolean;
  readonly securing: boolean;
  readonly startFailed: boolean;
  /** What became of the interrupt's commit of A's work; failed or pending: nothing starts. */
  readonly commit?: InterruptCommit | undefined;
  readonly onCheckAgain: () => void;
}) {
  const { t } = useTranslation();
  const { attempt } = switchFrom;
  const option = check.data?.interrupt;

  const secure = switchFrom.secure;
  if (interrupted && commit?.state === 'failed') {
    const values = { attempt, code: commit.code };

    return (
      <InlineNote tone="danger" icon={productIcons.commit} role="alert">
        {secure === undefined
          ? t('switchAgent.dialog.commitFailedAfterInterrupt', values)
          : commit.action === 'work-snapshot'
            ? secure === 'set-aside'
              ? t('switchAgent.dialog.setAsideFailedAfterInterrupt', values)
              : t('switchAgent.dialog.discardFailedAfterInterrupt', values)
            : secure === 'set-aside'
              ? t('switchAgent.dialog.recordsFailedAfterSetAside', values)
              : t('switchAgent.dialog.recordsFailedAfterInterrupt', values)}
      </InlineNote>
    );
  }

  if (interrupted && commit?.state === 'pending') {
    return (
      <InlineNote tone="info" icon="loader" role="status">
        {t('switchAgent.dialog.commitPendingAfterInterrupt', { attempt })}
      </InlineNote>
    );
  }

  if (interrupted) {
    return startFailed ? (
      // Why the start failed is the status, said under this.
      <InlineNote icon={null}>
        {secure === 'set-aside'
          ? t('switchAgent.dialog.startFailedSetAside', { attempt })
          : secure === 'discard'
            ? t('switchAgent.dialog.startFailedDiscarded', { attempt })
            : option?.kind === 'available' && option.work === 'commit'
              ? t('switchAgent.dialog.startFailedCommitted', { attempt })
              : t('switchAgent.dialog.startFailedNone', { attempt })}
      </InlineNote>
    ) : null;
  }

  if (securing) {
    return (
      <Typography as="p" variant="body-sm" className="text-content-secondary" role="status">
        {t('switchAgent.dialog.cancelLocked', { attempt })}
      </Typography>
    );
  }

  if (interruptError !== undefined) {
    return (
      <SwitchInterruptRefusal
        attempt={attempt}
        error={interruptError}
        checking={check.isFetching}
        onCheckAgain={onCheckAgain}
      />
    );
  }

  if (check.isPending) {
    return (
      <p role="status" className="text-body-sm text-content-secondary">
        {t('switchAgent.dialog.reading', { attempt })}
      </p>
    );
  }

  if (check.isError && !option) {
    return (
      <InlineNote
        role="alert"
        tone="attention"
        title={t('switchAgent.dialog.readFailedTitle', { attempt })}
        actions={<CheckAgainButton checking={check.isFetching} onCheckAgain={onCheckAgain} />}
      >
        {t('switchAgent.dialog.readFailedBody')}
      </InlineNote>
    );
  }

  return option?.kind === 'unavailable' ? (
    <SwitchInterruptRefusal
      attempt={attempt}
      unavailable={option}
      checking={check.isFetching}
      onCheckAgain={onCheckAgain}
    />
  ) : null;
}
