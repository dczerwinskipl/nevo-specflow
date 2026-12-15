import { QueryClient } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';
import { invalidateAfterTaskDocumentSave, taskAuthoringKeys } from './queries';

describe('invalidateAfterTaskDocumentSave', () => {
  it("refreshes the Task's caches and the Specification's actions (its drafts gate reads task.md)", async () => {
    const queryClient = new QueryClient();
    const keys = [
      taskAuthoringKeys.taskActions('spec-a', 'task-1'),
      taskAuthoringKeys.documents('spec-a', 'task-1'),
      taskAuthoringKeys.specificationActions('spec-a'),
      taskAuthoringKeys.specificationActions('spec-b'),
    ];
    for (const key of keys) {
      queryClient.setQueryData(key, {});
    }

    await invalidateAfterTaskDocumentSave(queryClient, 'spec-a');

    expect(keys.map((key) => queryClient.getQueryState(key)?.isInvalidated)).toEqual([
      true,
      true,
      true,
      false,
    ]);
  });
});
