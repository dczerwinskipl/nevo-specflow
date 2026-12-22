import type { ReactNode } from 'react';
import { DocumentDraftProvider } from '../features/documents/editor/DocumentDraftProvider';
import { ChangesViewerStateProvider } from '../features/git/changes/state/changesTabState';
import { SessionStateProvider } from '../features/sessions/SessionStateProvider';
import { SpecificationStateProvider } from '../features/specs/SpecificationStateProvider';
import { SupportSectionStateProvider } from '../features/tasks/authoring/supportSectionState';
import { NotificationProvider } from '../shared/notifications/notifications';

/**
 * Visit-scoped (never persisted) state of the application. Every store belongs to its owning
 * feature and is separate, so updating one never re-renders readers of another.
 */
export function VisitStateProvider({ children }: { children: ReactNode }) {
  return (
    <NotificationProvider>
      <DocumentDraftProvider>
        <SessionStateProvider>
          <SpecificationStateProvider>
            <ChangesViewerStateProvider>
              <SupportSectionStateProvider>{children}</SupportSectionStateProvider>
            </ChangesViewerStateProvider>
          </SpecificationStateProvider>
        </SessionStateProvider>
      </DocumentDraftProvider>
    </NotificationProvider>
  );
}
