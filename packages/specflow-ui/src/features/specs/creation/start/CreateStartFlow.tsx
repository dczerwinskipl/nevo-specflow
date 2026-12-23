import { useEffect, useState } from 'react';
import { CreateProjectForm } from '../form/CreateProjectForm';
import { useCreateOperationStorage } from '../operation/createOperationStorage';

/**
 * New specification on a project Runtime: one form, whose first line chooses the way to start.
 * "Back to form" of an operation's page (`restoreDraftOf`) opens it with that operation's draft,
 * once; a plain entry opens it empty.
 */
export function CreateStartFlow({
  onStarted,
  restoreDraftOf,
}: {
  onStarted: (operationId: string) => void;
  restoreDraftOf?: string;
}) {
  const storage = useCreateOperationStorage();
  const [restored] = useState(() =>
    restoreDraftOf ? storage.loadDraft(restoreDraftOf) : undefined,
  );
  // The restored draft is consumed by the first render: a reload of the form starts clean again.
  useEffect(() => {
    if (restored) {
      storage.clearDraft(restored.operationId);
    }
  }, [restored, storage]);

  return <CreateProjectForm onStarted={onStarted} initialDraft={restored} />;
}
