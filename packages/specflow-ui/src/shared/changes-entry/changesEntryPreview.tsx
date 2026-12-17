import { createContext, useContext, type ReactNode } from 'react';
import type { AppWorkspaceSplitMode, SecondaryStackDefinition } from '@nevo/ui';
import type { SessionStepAttempt } from '@nevo/specflow-contracts/sessions';
import type { WorkflowHistory } from '@nevo/specflow-contracts/workflow';

/**
 * Where a commit's entry point sits (docs/ideas/specflow-ui/changes-viewer.md §3): it decides how
 * the Changes viewer opens (a Session tab, pushed on a history stack, replacing Now's Secondary).
 */
export type CommitEntryPlacement = 'session-conversation' | 'history' | 'now';

/** Starts a Secondary stack where the caller is (a tab, or the current flow on a narrow layout). */
export type OpenSecondaryStack = <
  TRoot extends object,
  TData,
  TPages extends { [K in keyof TPages]: object },
>(
  stack: SecondaryStackDefinition<TRoot, TData, TPages>,
  params: TRoot,
) => Promise<boolean>;

/**
 * Entry points of the Changes viewer (#418) that are not product behaviour yet: the owner reviews
 * them in a Storybook presentation mock first. Nothing in the application provides this context,
 * so every hook below returns nothing and the screens render exactly as without it.
 */
export interface ChangesEntryPreview {
  /** The action at the end of a committed attempt's line ("View changes ›"). */
  readonly commitAction?: (commit: {
    /** Full or abbreviated commit id, as the line has it. */
    readonly sha: string;
    readonly placement: CommitEntryPlacement;
  }) => ReactNode;
  /** A Session Context section after Work (the Session's committed attempts). */
  readonly sessionContextSection?: (session: {
    readonly sessionId: string;
    readonly open: OpenSecondaryStack;
  }) => ReactNode;
  /**
   * The Full Task workspace's split while the viewer is shown there: it opens wide (O2), which the
   * fixed `primary` split cannot. A Secondary screen asking for wide presentation is a DS gap.
   */
  readonly taskWorkspaceSplit?: AppWorkspaceSplitMode;
  /**
   * The redesigned hand-off record of the Session conversation (changes-viewer.md §11), rendered
   * from the facts the record already read, in place of today's record.
   */
  readonly handoffRecord?: (record: HandoffRecordInput) => ReactNode;
}

/** What the Session's hand-off record knows of one ended attempt (its subject's history). */
export interface HandoffRecordInput {
  readonly sessionId: string;
  readonly specId: string;
  readonly taskId: string | undefined;
  readonly collection: 'current' | 'archive';
  readonly attempt: SessionStepAttempt;
  /** The Session's latest attempt. */
  readonly latest: boolean;
  /** The subject's workflow history; absent when it could not be read (or is not read). */
  readonly history: WorkflowHistory | undefined;
}

const ChangesEntryPreviewContext = createContext<ChangesEntryPreview>({});

/** Provided only by the #418 presentation mock (`src/mocks/changes-viewer`). */
export const ChangesEntryPreviewProvider = ChangesEntryPreviewContext.Provider;

export function useChangesEntryPreview(): ChangesEntryPreview {
  return useContext(ChangesEntryPreviewContext);
}
