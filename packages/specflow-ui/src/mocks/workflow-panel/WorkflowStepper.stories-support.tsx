import { useId, useState, type ReactNode } from 'react';
import { ArrowDown, ArrowRight, Circle, CircleCheck, CircleDot, Flag, Undo2 } from 'lucide-react';
import { Icon, Typography, cn, hitAreaBlockClassName } from '@nevo/ui';
import { DisclosureToggle, TextAction } from '../../shared/actions';
import { productIcons } from '../../shared/product-icons';
import { ReturnStepDialog } from '../../features/tasks/execution/ReturnStepDialog';
import { useCopy, type Copy } from './copy.stories-support';
import type {
  Actor,
  Arrival,
  AttemptView,
  PanelScenario,
  ResultView,
  StepView,
  Tone,
} from './fixtures.stories-support';

/*
 * PRESENTATION MOCK ONLY: the Workflow panel as one vertical stepper (owner's direction,
 * 2026-12-11). One list of the declared steps; the current step is the one highlighted card with
 * its goal, where its results lead and the one operation the workflow offers here (Return, the
 * existing command, through the existing ReturnStepDialog). Results are information, never
 * buttons: neutral text with a direction glyph, no link colour, no hover. Technical metadata only
 * under "Definition details". Execution history opens the existing history (a no-op here).
 */

const toneText: Record<Tone, string> = {
  neutral: 'text-content-secondary',
  success: 'text-status-success',
  attention: 'text-status-attention',
};

function actorName(copy: Copy, actor: Actor) {
  return actor.kind === 'you' ? copy.you : actor.name;
}

/** One result and where it leads: information only. */
function ResultLine({
  result,
  quiet = false,
}: {
  readonly result: ResultView;
  readonly quiet?: boolean;
}) {
  const copy = useCopy();
  const glyph =
    result.direction === 'back'
      ? Undo2
      : result.direction === 'end'
        ? Flag
        : result.direction === 'next'
          ? ArrowDown
          : ArrowRight;

  return (
    <li
      className="flex min-w-0 items-start gap-2 text-body-sm"
      data-result-direction={result.direction}
    >
      <span className="flex h-5 shrink-0 items-center">
        <Icon name={glyph} size="sm" aria-hidden="true" className="text-content-muted" />
      </span>
      <span className="min-w-0 [overflow-wrap:anywhere]">
        <span className={quiet ? 'text-content-secondary' : 'text-content-primary'}>
          {result.label}
        </span>
        <span className="text-content-muted">{' → '}</span>
        <span className="text-content-secondary">{result.to ?? copy.end}</span>
      </span>
    </li>
  );
}

function arrivalText(copy: Copy, arrival: Arrival) {
  return arrival.kind === 'sent-back'
    ? copy.sentBack(arrival.result, arrival.from)
    : copy.returnedBy(actorName(copy, arrival.who), arrival.from);
}

/** The finished attempts of a step, oldest first, each with why it ran again. */
function AttemptList({ attempts }: { readonly attempts: readonly AttemptView[] }) {
  const copy = useCopy();

  return (
    <ol className="grid gap-2" data-attempts="">
      {attempts.map((attempt) => (
        <li key={attempt.attempt} className="grid min-w-0 gap-0.5 text-body-sm">
          {attempt.arrived ? (
            <span className="flex min-w-0 items-start gap-1.5 text-content-muted">
              <Icon name={Undo2} size="sm" aria-hidden="true" className="mt-0.5 shrink-0" />
              <span className="[overflow-wrap:anywhere]">{arrivalText(copy, attempt.arrived)}</span>
            </span>
          ) : null}
          <span className="[overflow-wrap:anywhere]">
            <span className="text-content-secondary">{`${copy.attempt(attempt.attempt)} · `}</span>
            <span className={toneText[attempt.result.tone ?? 'neutral']}>
              {attempt.result.label}
            </span>
            <span className="text-content-muted">{` → ${attempt.result.to ?? copy.end}`}</span>
          </span>
          <span className="text-content-muted [overflow-wrap:anywhere]">
            {`${actorName(copy, attempt.actor)} · ${copy.ago(attempt.ago)}`}
          </span>
        </li>
      ))}
    </ol>
  );
}

/** The step marker in its fixed column; the rail runs on to the next step. */
function Marker({
  state,
  tone,
}: {
  readonly state: StepView['state'];
  readonly tone?: 'attention';
}) {
  return state === 'done' ? (
    <Icon name={CircleCheck} size="sm" aria-hidden="true" className="text-status-success" />
  ) : state === 'current' ? (
    <Icon
      name={CircleDot}
      size="sm"
      aria-hidden="true"
      className={tone === 'attention' ? 'text-status-attention' : 'text-status-info'}
    />
  ) : (
    <Icon name={Circle} size="sm" aria-hidden="true" className="text-content-muted" />
  );
}

function Rail({ last }: { readonly last: boolean }) {
  return last ? null : (
    <span aria-hidden="true" className="absolute top-7 bottom-0 left-[11px] w-px bg-divider" />
  );
}

/** A step the run is not at: collapsed to what flows from it; expands to its goal and attempts. */
function OtherStep({ step, last }: { readonly step: StepView; readonly last: boolean }) {
  const copy = useCopy();
  const [open, setOpen] = useState(false);
  const bodyId = useId();
  const latest = step.attempts.at(-1);
  const expandable = step.goal !== undefined || step.attempts.length > 0;
  const summary =
    step.state === 'done' && latest
      ? [
          latest.result.label,
          ...(step.attempts.length > 1 ? [copy.attempts(step.attempts.length)] : []),
          copy.ago(latest.ago),
        ].join(' · ')
      : undefined;
  const header = (
    <>
      <span className="relative flex h-6 w-6 shrink-0 items-center justify-center">
        <Marker state={step.state} />
      </span>
      <span
        className={cn(
          'min-w-0 flex-1 text-body-md [overflow-wrap:anywhere]',
          step.state === 'done' ? 'text-content-primary' : 'text-content-secondary',
        )}
      >
        {step.title}
      </span>
      {expandable ? (
        <Icon
          name="chevron-down"
          size="sm"
          aria-hidden="true"
          className={cn(
            'mt-1 shrink-0 text-content-muted transition-transform motion-reduce:transition-none',
            open && 'rotate-180',
          )}
        />
      ) : null}
    </>
  );

  return (
    <li className="relative grid min-w-0 pb-4" data-step-state={step.state}>
      <Rail last={last} />
      {expandable ? (
        <button
          type="button"
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={() => setOpen((value) => !value)}
          className={cn(
            'flex min-w-0 items-start gap-3 rounded-control text-left hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-focus-ring',
            hitAreaBlockClassName,
          )}
        >
          {header}
        </button>
      ) : (
        <div className="flex min-w-0 items-start gap-3">{header}</div>
      )}
      <div className="grid min-w-0 gap-1.5 pl-9" id={bodyId}>
        {summary ? (
          <Typography
            as="p"
            variant="body-sm"
            className="text-content-muted [overflow-wrap:anywhere]"
          >
            {summary}
          </Typography>
        ) : null}
        {step.state === 'todo' ? (
          step.results ? (
            <ul className="grid gap-0.5">
              {step.results.map((result) => (
                <ResultLine key={result.label} result={result} quiet />
              ))}
            </ul>
          ) : (
            <Typography as="p" variant="body-sm" className="text-content-muted">
              {step.attempts.length > 0 ? null : copy.notReached}
            </Typography>
          )
        ) : null}
        {step.state === 'todo' && latest ? (
          <Typography
            as="p"
            variant="body-sm"
            className="text-content-muted [overflow-wrap:anywhere]"
          >
            {`${copy.ranBefore}: ${latest.result.label} · ${copy.ago(latest.ago)}`}
          </Typography>
        ) : null}
        {open ? (
          <div className="grid gap-2 pt-1" data-step-detail="">
            {step.goal ? (
              <Typography
                as="p"
                variant="body-sm"
                className="text-content-primary [overflow-wrap:anywhere]"
              >
                {step.goal}
              </Typography>
            ) : null}
            {step.attempts.length > 0 ? <AttemptList attempts={step.attempts} /> : null}
          </div>
        ) : null}
      </div>
    </li>
  );
}

/** The current step: the one card. */
function CurrentStep({
  scenario,
  step,
  last,
  onReturn,
  onOpenTasks,
}: {
  readonly scenario: PanelScenario;
  readonly step: StepView;
  readonly last: boolean;
  readonly onReturn: () => void;
  readonly onOpenTasks: () => void;
}) {
  const copy = useCopy();
  const heldId = useId();
  const [earlier, setEarlier] = useState(false);
  const { current } = scenario;
  const confirm = current.status === 'confirm';
  const targets = current.returnTargets ?? [];
  const restartOnly = targets.length === 1 && targets[0]!.step === step.id;
  const returnLabel =
    targets.length === 1
      ? restartOnly
        ? copy.startAgain(step.title)
        : copy.returnTo(targets[0]!.title)
      : copy.returnEarlier;
  const returnHelp =
    targets.length > 1
      ? copy.returnHelpChoose(
          targets.map((target) =>
            target.step === step.id ? copy.startAgain(target.title).toLowerCase() : target.title,
          ),
        )
      : restartOnly
        ? copy.restartHelp
        : copy.returnHelp;
  const facts =
    current.status === 'waiting'
      ? undefined
      : [
          current.attempt !== undefined && current.attempt > 1
            ? copy.attempt(current.attempt)
            : undefined,
          confirm
            ? current.actor
              ? actorName(copy, current.actor)
              : undefined
            : current.actor?.kind === 'you'
              ? copy.youWorking
              : current.actor?.kind === 'agent'
                ? copy.agentWorking
                : current.actor
                  ? copy.personWorking(current.actor.name)
                  : undefined,
          current.since
            ? confirm
              ? copy.finishedAgo(current.since)
              : copy.since(current.since)
            : undefined,
        ]
          .filter(Boolean)
          .join(' · ');

  return (
    <li className="relative grid min-w-0 pb-4" data-step-state="current" aria-current="step">
      <Rail last={last} />
      <div
        className={cn(
          'relative -mx-2 grid min-w-0 gap-3 rounded-surface border bg-surface-raised px-2 py-2.5',
          confirm ? 'border-status-attention/50' : 'border-status-info/40',
        )}
        data-current-card=""
      >
        <div className="flex min-w-0 items-start gap-3">
          <span className="flex h-6 w-6 shrink-0 items-center justify-center">
            <Marker state="current" {...(confirm ? { tone: 'attention' as const } : {})} />
          </span>
          <span className="min-w-0 flex-1 text-body-md font-medium text-content-primary [overflow-wrap:anywhere]">
            {step.title}
          </span>
          <span
            className={cn(
              'mt-0.5 shrink-0 text-body-sm font-medium',
              confirm ? 'text-status-attention' : 'text-status-info',
            )}
          >
            {confirm ? copy.waitingForYou : copy.current}
          </span>
        </div>

        <div className="grid min-w-0 gap-3 pl-9">
          {facts || current.arrived || step.goal ? (
            <div className="grid min-w-0 gap-1">
              {facts ? (
                <Typography
                  as="p"
                  variant="body-sm"
                  className="text-content-secondary [overflow-wrap:anywhere]"
                >
                  {facts}
                </Typography>
              ) : null}
              {current.arrived ? (
                <p className="flex min-w-0 flex-wrap items-baseline gap-x-2 text-body-sm">
                  <span className="text-content-secondary [overflow-wrap:anywhere]">
                    {`${arrivalText(copy, current.arrived)} · ${copy.ago(current.arrived.ago)}`}
                  </span>
                  <TextAction chevron="navigate" className="text-body-sm">
                    {copy.viewFeedback}
                  </TextAction>
                </p>
              ) : null}
              {step.goal ? (
                <Typography
                  as="p"
                  variant="body-md"
                  className="pt-1 text-content-primary [overflow-wrap:anywhere]"
                >
                  {step.goal}
                </Typography>
              ) : null}
              {step.attempts.length > 0 && !confirm ? (
                <div className="grid gap-1.5">
                  <DisclosureToggle
                    expanded={earlier}
                    onClick={() => setEarlier((value) => !value)}
                  >
                    {copy.earlierAttempts(step.attempts.length)}
                  </DisclosureToggle>
                  {earlier ? <AttemptList attempts={step.attempts} /> : null}
                </div>
              ) : null}
            </div>
          ) : null}

          {current.wait ? (
            <p className="flex min-w-0 flex-wrap items-baseline gap-x-2 text-body-sm">
              <span className="text-content-secondary">
                {copy.tasksOpen(current.wait.open, current.wait.total)}
              </span>
              <TextAction chevron="navigate" className="text-body-sm" onClick={onOpenTasks}>
                {copy.seeTasks}
              </TextAction>
            </p>
          ) : null}

          <div className="grid min-w-0 gap-1.5 border-t border-divider pt-3">
            {confirm && current.proposal ? (
              <>
                <Typography as="p" variant="label-sm" className="text-content-muted">
                  {copy.proposal}
                </Typography>
                <ul className="grid gap-0.5">
                  <ResultLine result={current.proposal} />
                </ul>
                <Typography as="p" variant="body-sm" className="text-content-secondary">
                  {copy.decideInNow}
                </Typography>
              </>
            ) : (
              <>
                <Typography as="p" variant="label-sm" className="text-content-muted">
                  {current.status === 'waiting'
                    ? copy.then
                    : current.actor?.kind === 'agent'
                      ? copy.whenFinishesAgent
                      : copy.whenFinishes}
                </Typography>
                <ul className="grid gap-0.5">
                  {(step.results ?? []).map((result) => (
                    <ResultLine
                      key={result.label}
                      result={
                        current.status === 'waiting'
                          ? {
                              ...result,
                              label: copy.automatically.replace(/^./, (c) => c.toUpperCase()),
                            }
                          : result
                      }
                    />
                  ))}
                </ul>
              </>
            )}
          </div>

          {targets.length > 0 && !confirm ? (
            <div className="grid min-w-0 gap-0.5 border-t border-divider pt-3" data-return="">
              <TextAction
                className="inline-flex w-fit items-center gap-1.5 text-body-sm disabled:text-content-muted disabled:no-underline"
                disabled={current.held !== undefined}
                {...(current.held ? { 'aria-describedby': heldId } : {})}
                onClick={onReturn}
              >
                <Icon name={Undo2} size="sm" aria-hidden="true" className="shrink-0" />
                {returnLabel}
              </TextAction>
              <Typography
                as="p"
                variant="body-sm"
                id={heldId}
                className={cn(
                  '[overflow-wrap:anywhere]',
                  current.held ? 'text-content-secondary' : 'text-content-muted',
                )}
                data-return-held={current.held ?? ''}
              >
                {current.held ? copy.held[current.held] : returnHelp}
              </Typography>
            </div>
          ) : null}
        </div>
      </div>
    </li>
  );
}

function FooterRow({
  icon,
  label,
  help,
  trailing,
  onPress,
  expanded,
}: {
  readonly icon: Parameters<typeof Icon>[0]['name'];
  readonly label: string;
  readonly help?: string;
  readonly trailing: 'navigate' | 'disclosure';
  readonly onPress: () => void;
  readonly expanded?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onPress}
      {...(trailing === 'disclosure' ? { 'aria-expanded': expanded ?? false } : {})}
      className={cn(
        'flex w-full min-w-0 items-start gap-3 rounded-control py-1.5 text-left hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-focus-ring',
        hitAreaBlockClassName,
      )}
    >
      <span className="flex h-6 w-6 shrink-0 items-center justify-center">
        <Icon name={icon} size="sm" aria-hidden="true" className="text-content-secondary" />
      </span>
      <span className="grid min-w-0 flex-1 gap-0.5">
        <span className="text-body-md text-content-primary">{label}</span>
        {help ? <span className="text-body-sm text-content-muted">{help}</span> : null}
      </span>
      <Icon
        name={trailing === 'navigate' ? 'chevron-right' : 'chevron-down'}
        size="sm"
        aria-hidden="true"
        className={cn(
          'mt-1 shrink-0 text-content-muted',
          trailing === 'disclosure' && expanded && 'rotate-180',
        )}
      />
    </button>
  );
}

function DefinitionDetails({ scenario }: { readonly scenario: PanelScenario }) {
  const copy = useCopy();
  const row = (label: string, value: ReactNode) => (
    <div className="grid min-w-0 grid-cols-[minmax(0,7rem)_minmax(0,1fr)] gap-2 text-body-sm">
      <dt className="text-content-muted">{label}</dt>
      <dd className="min-w-0 text-content-secondary [overflow-wrap:anywhere]">{value}</dd>
    </div>
  );

  return (
    <dl className="grid gap-1.5 pb-2 pl-9" data-definition-details="">
      {row(copy.detailsWorkflow, <code className="font-mono">{scenario.workflow.id}</code>)}
      {row(copy.detailsVersion, scenario.workflow.version)}
      {row(copy.detailsRevision, <code className="font-mono">{scenario.workflow.revision}</code>)}
      {row(
        copy.detailsStepIds,
        <ul className="grid gap-0.5">
          {scenario.steps.map((step) => (
            <li key={step.id} className="[overflow-wrap:anywhere]">
              <code className="font-mono">{step.id}</code>
              <span className="text-content-muted">{` · ${step.title}`}</span>
            </li>
          ))}
        </ul>,
      )}
    </dl>
  );
}

export interface WorkflowStepperProps {
  readonly scenario: PanelScenario;
  /** The story opens the Return dialog at once. */
  readonly returnOpen?: boolean;
  readonly detailsOpen?: boolean;
  readonly onOpenHistory?: () => void;
  readonly onOpenTasks?: () => void;
}

export function WorkflowStepper({
  scenario,
  returnOpen = false,
  detailsOpen = false,
  onOpenHistory = () => undefined,
  onOpenTasks = () => undefined,
}: WorkflowStepperProps) {
  const copy = useCopy();
  const [returning, setReturning] = useState(returnOpen);
  const [details, setDetails] = useState(detailsOpen);
  const index = scenario.steps.findIndex((step) => step.id === scenario.currentId);
  const currentStep = scenario.steps[index]!;

  return (
    <div className="grid min-w-0 gap-5 p-4" data-workflow-stepper="">
      <div className="grid min-w-0 gap-0.5">
        <Typography as="p" variant="title-sm" className="[overflow-wrap:anywhere]">
          {scenario.workflow.title}
        </Typography>
        <Typography as="p" variant="body-sm" className="text-content-muted">
          {copy.stepOf(index + 1, scenario.steps.length)}
        </Typography>
      </div>

      <ol className="grid min-w-0" aria-label={copy.stepsLabel}>
        {scenario.steps.map((step, position) => {
          const last = position === scenario.steps.length - 1;

          return step.id === scenario.currentId ? (
            <CurrentStep
              key={step.id}
              scenario={scenario}
              step={step}
              last={last}
              onReturn={() => setReturning(true)}
              onOpenTasks={onOpenTasks}
            />
          ) : (
            <OtherStep key={step.id} step={step} last={last} />
          );
        })}
      </ol>

      <div className="grid min-w-0 gap-1 border-t border-divider pt-3">
        <FooterRow
          icon={productIcons.history}
          label={copy.history}
          help={copy.historyHelp}
          trailing="navigate"
          onPress={onOpenHistory}
        />
        <FooterRow
          icon="info"
          label={copy.details}
          trailing="disclosure"
          expanded={details}
          onPress={() => setDetails((open) => !open)}
        />
        {details ? <DefinitionDetails scenario={scenario} /> : null}
      </div>

      {scenario.current.returnTargets ? (
        <ReturnStepDialog
          open={returning}
          onOpenChange={setReturning}
          {...(scenario.current.status === 'working' ? { currentTitle: currentStep.title } : {})}
          targets={scenario.current.returnTargets}
          pending={false}
          error={undefined}
          onSubmit={() => setReturning(false)}
        />
      ) : null}
    </div>
  );
}
