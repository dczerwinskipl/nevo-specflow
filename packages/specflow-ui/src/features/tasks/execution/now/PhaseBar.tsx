import { useTranslation } from 'react-i18next';
import { cn } from '@nevo/ui';
import type { PhaseBar as PhaseBarFacts, PhaseSegmentState } from './phases';

/** The Task bar's colours with the Task bar's meanings: done, the step the run is in, to come. */
const segmentTone: Record<PhaseSegmentState, string> = {
  done: 'bg-status-success',
  current: 'bg-status-info',
  future: 'bg-progress-track',
};

function Segments({ states }: { readonly states: readonly PhaseSegmentState[] }) {
  return (
    <>
      {states.map((state, index) => (
        <div
          key={index}
          className={cn('h-full min-w-0 flex-1 rounded-[2px]', segmentTone[state])}
          data-phase-segment={state}
        />
      ))}
    </>
  );
}

/**
 * The Specification's phase bar (O4 = D): one short segment per preparation step, one wide segment
 * for the execution (the wait for the Tasks), one short segment per finish step; Preparation,
 * Execution and Finish under it, the current phase highlighted. Widths are emphasis only.
 */
export function PhaseBar({ phases }: { readonly phases: PhaseBarFacts }) {
  const { t } = useTranslation();
  const label = (phase: PhaseBarFacts['current']) => (
    <span
      className={cn(
        'whitespace-nowrap text-body-sm',
        phases.current === phase ? 'font-medium text-status-info' : 'text-content-muted',
      )}
      data-phase-label={phase}
    >
      {t(`workflowExecution.nowGrammar.phases.${phase}`)}
    </span>
  );

  return (
    <div
      className="grid gap-1"
      role="img"
      aria-label={[
        t('workflowExecution.nowGrammar.phases.preparation'),
        t('workflowExecution.nowGrammar.phases.execution'),
        t('workflowExecution.nowGrammar.phases.finish'),
      ].join(' · ')}
      data-now-phase-bar=""
    >
      <div className="flex h-progress-track w-full gap-1">
        {phases.preparation.length > 0 ? (
          <div
            className="flex min-w-0 gap-0.5"
            style={{ flex: `${phases.preparation.length} 1 0` }}
          >
            <Segments states={phases.preparation} />
          </div>
        ) : null}
        <div className="flex min-w-0" style={{ flex: '6 1 0' }}>
          <Segments states={[phases.execution]} />
        </div>
        {phases.finish.length > 0 ? (
          <div className="flex min-w-0 gap-0.5" style={{ flex: `${phases.finish.length} 1 0` }}>
            <Segments states={phases.finish} />
          </div>
        ) : null}
      </div>
      {/* The outer phases at the edges, Execution centred between them, never overlapping. */}
      <div className="grid w-full grid-cols-[auto_minmax(0,1fr)_auto] items-baseline gap-2">
        {label('preparation')}
        <span className="min-w-0 truncate text-center">{label('execution')}</span>
        {label('finish')}
      </div>
    </div>
  );
}
