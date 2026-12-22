import { contributeTo, type UiModule } from '../../app/ui-modules/contracts';
import { specificationAttentionItems, specificationWorkSections } from '../specs';
import { sessionWorkflowNotices } from '../sessions';
import {
  SessionStepHistoryEntry,
  SessionStepNotice,
} from './contributions/session-conversation/SessionStepNotice';
import { SessionChangesSection } from './contributions/session-context/SessionChangesSection';
import { taskAttentionEntry } from './contributions/specification-overview/attentionEntries';
import { TasksSummarySection } from './contributions/specification-overview/TasksSummarySection';
import { SpecificationDetailsSection } from './contributions/specification-overview/SpecificationDetailsSection';

export const tasksUiModule: UiModule = {
  id: 'specflow.tasks',
  contributions: [
    contributeTo(specificationWorkSections, {
      id: 'specflow.tasks.summary',
      slot: 'main',
      // Always in its place: without Tasks an inline empty state says when they appear.
      Component: TasksSummarySection,
    }),
    contributeTo(specificationWorkSections, {
      id: 'specflow.tasks.details',
      // Secondary, last: the workflow the Specification runs and its key (spec §5.5).
      slot: 'details',
      Component: SpecificationDetailsSection,
    }),
    contributeTo(specificationAttentionItems, {
      id: 'specflow.tasks.attention',
      getItems: ({ specId, data, actions }) => {
        const source = data.featureAttention?.tasks;
        if (!source || (source.state === 'unavailable' && source.reason === 'source_unavailable')) {
          return { state: 'unavailable' };
        }

        if (source.state !== 'available') {
          return { state: 'excluded' };
        }

        return source.items.map((item) => taskAttentionEntry(item, { specId, data, actions }));
      },
    }),
    // The agent's Session of a step: continue the step there when its agent stopped.
    contributeTo(sessionWorkflowNotices, {
      id: 'specflow.tasks.session-step',
      Component: SessionStepNotice,
      HistoryEntry: SessionStepHistoryEntry,
      // Context's Changes: the Session's committed attempts (#418, O3).
      ContextSection: SessionChangesSection,
    }),
  ],
};
