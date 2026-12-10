import { Button, Icon, Typography, cn } from '@nevo/ui';
import { productIcons } from '../../shared/product-icons';
import { WorkspaceSection } from '../../shared/workspace-section';
import { useCopy } from './copy.stories-support';
import { SPEC_STEPS, SPEC_VISITED, specWorkflow, type MockStep } from './fixtures.stories-support';

/*
 * PRESENTATION MOCK ONLY: the Workflow inspector behind NOW's named "Workflow" entry. Secondary
 * panel on split layouts, the stacked Secondary screen on Narrow (AppWorkspace does both). It keeps
 * three facts apart and never draws a line of steps as progress:
 * - where it is now (the current step, its purpose);
 * - what can happen next from here (the outgoing transitions, automatic or by a person, and the
 *   management operation the projection allows: Return);
 * - the path actually taken (executed history, repeats included), then the definition's steps
 *   with their own transitions (a graph read as a list).
 * Spec: the full definition graph has no HTTP read today (design.md, contract gaps).
 */

export function WorkflowInspector({
  openTasks,
  current = 'wait-for-tasks',
  steps = SPEC_STEPS,
  visited = SPEC_VISITED,
  workflow = specWorkflow,
  allowReturn = true,
}: {
  readonly openTasks: number;
  readonly current?: string;
  readonly steps?: readonly MockStep[];
  readonly visited?: readonly string[];
  readonly workflow?: {
    readonly title: string;
    readonly version: number;
    readonly revision: string;
  };
  /** The projection offers Return (Specification wait step); a Task's way back is a finish result. */
  readonly allowReturn?: boolean;
}) {
  const copy = useCopy();
  const title = (id: string) =>
    steps.find((step) => step.id === id)?.title ?? (id === 'end' ? 'Done' : id);
  const step = steps.find((candidate) => candidate.id === current)!;
  const position = steps.indexOf(step) + 1;
  const path = visited.map((id, index) => ({
    id,
    index,
    count: visited.slice(0, index + 1).filter((v) => v === id).length,
  }));

  return (
    <div className="grid gap-6 p-4" data-mock-inspector="">
      <div className="grid gap-1">
        <Typography as="p" variant="title-sm">
          {workflow.title}
        </Typography>
        <Typography as="p" variant="body-sm" className="text-content-muted">
          {`v${workflow.version} · ${workflow.revision}`}
        </Typography>
      </div>

      <WorkspaceSection aria-labelledby="inspector-now">
        <WorkspaceSection.Header
          id="inspector-now"
          title={copy.whereNow}
          icon={productIcons.now}
          headingTag="h3"
        />
        <div className="grid gap-1">
          <Typography as="p" variant="body-md" className="font-medium">
            {step.title}
          </Typography>
          <Typography as="p" variant="body-sm" className="text-content-muted">
            {copy.stepOf(position, steps.length)}
            {step.kind === 'wait' ? ` · ${copy.taskExecution}` : ''}
          </Typography>
          <Typography as="p" variant="body-sm" className="text-content-secondary">
            {step.purpose}
          </Typography>
        </div>
      </WorkspaceSection>

      <WorkspaceSection aria-labelledby="inspector-next">
        <WorkspaceSection.Header
          id="inspector-next"
          title={copy.canGoNext}
          icon="arrow-right"
          headingTag="h3"
        />
        <ul className="grid gap-3">
          {step.next.map((transition) => (
            <li key={transition.label} className="flex min-w-0 items-start gap-3">
              <span className="flex h-6 shrink-0 items-center">
                <Icon
                  name={transition.back ? 'undo' : 'arrow-right'}
                  size="sm"
                  aria-hidden="true"
                  className="text-content-secondary"
                />
              </span>
              <span className="grid min-w-0 flex-1 gap-0.5">
                <span className="text-body-md text-content-primary">
                  {transition.back
                    ? copy.goesBack(title(transition.to))
                    : copy.goesTo(title(transition.to))}
                </span>
                <span className="text-body-sm text-content-muted">
                  {transition.auto
                    ? `${transition.label} · ${copy.automatically} · ${copy.openTasks(openTasks)}`
                    : `${transition.label} · ${copy.byYou}`}
                </span>
              </span>
              {transition.back && allowReturn ? (
                <Button size="sm" variant="secondary">
                  {copy.returnTo}
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      </WorkspaceSection>

      <WorkspaceSection aria-labelledby="inspector-path">
        <WorkspaceSection.Header
          id="inspector-path"
          title={copy.pathSoFar}
          icon={productIcons.history}
          headingTag="h3"
        />
        <ol className="grid gap-0.5">
          {path.map((entry) => {
            const now = entry.index === path.length - 1;

            return (
              <li key={entry.index} className="flex min-w-0 items-center gap-3 py-0.5 text-body-sm">
                <Icon
                  name={now ? productIcons.now : 'circle-check'}
                  size="sm"
                  aria-hidden="true"
                  className={now ? 'text-status-info' : 'text-content-muted'}
                />
                <span
                  className={cn(
                    'min-w-0 [overflow-wrap:anywhere]',
                    now ? 'font-medium text-content-primary' : 'text-content-secondary',
                  )}
                >
                  {title(entry.id)}
                  {entry.count > 1 ? (
                    <span className="text-content-muted">{` · attempt ${entry.count}`}</span>
                  ) : null}
                  {now ? <span className="text-status-info">{` · ${copy.current}`}</span> : null}
                </span>
              </li>
            );
          })}
        </ol>
      </WorkspaceSection>

      <WorkspaceSection aria-labelledby="inspector-steps">
        <WorkspaceSection.Header
          id="inspector-steps"
          title={copy.allSteps}
          icon={productIcons.workflowStep}
          headingTag="h3"
          count={steps.length}
        />
        <ul className="grid gap-2">
          {steps.map((candidate) => (
            <li key={candidate.id} className="grid min-w-0 gap-0.5 text-body-sm">
              <span
                className={cn(
                  'font-medium',
                  candidate.id === current ? 'text-status-info' : 'text-content-primary',
                )}
              >
                {candidate.title}
                {candidate.kind === 'wait' ? (
                  <span className="font-normal text-content-muted">{` · ${copy.wait}`}</span>
                ) : null}
              </span>
              <span className="text-content-muted [overflow-wrap:anywhere]">
                {candidate.next
                  .map((transition) => `${transition.label} → ${title(transition.to)}`)
                  .join(' · ')}
              </span>
            </li>
          ))}
        </ul>
      </WorkspaceSection>
    </div>
  );
}
