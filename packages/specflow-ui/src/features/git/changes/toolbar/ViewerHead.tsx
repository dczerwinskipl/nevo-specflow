import type { ReactNode } from 'react';
import type { CommitChanges } from '@nevo/specflow-contracts/documents';
import type { ViewerFrame } from '../viewerFrame';
import {
  ChangesHead,
  ChangesToolbar,
  ChangesToolbarActions,
  type ChangesToolbarActionsProps,
} from './ChangesHead';
import { StackedControls } from './stackedChrome';

/**
 * The viewer's controls where its layout shows them: in a pane one compact sticky toolbar row
 * (the attempt, the files pill, the counts, the diff actions, ⋯); on a phone the files pill and the
 * actions in the screen's header (or, under a tab strip, the row right under it) and in the
 * floating row, and the identity as the list's start.
 */
export function ViewerHead({
  frame,
  facts,
  totals,
  jump,
  pill,
  actions,
}: {
  readonly frame: ViewerFrame;
  /** The identity in a row of its own: a phone's. */
  readonly facts: ReactNode;
  /** `undefined` while the manifest loads. */
  readonly totals: CommitChanges['totals'] | undefined;
  /** The pane's files pill with its picker. */
  readonly jump: ReactNode;
  /** A phone's files pill. */
  readonly pill: ReactNode;
  readonly actions: ChangesToolbarActionsProps;
}) {
  if (frame.stacked) {
    return (
      <>
        <StackedControls
          chrome={frame.stacked}
          pill={pill}
          actions={<ChangesToolbarActions {...actions} />}
        />
        <ChangesHead facts={facts} spaced={frame.namedByHost} />
      </>
    );
  }

  return (
    <ChangesToolbar
      identity={frame.identity}
      source={frame.source}
      showSha={frame.showSha}
      namedByHost={frame.namedByHost}
      freshness={frame.freshness}
      totals={totals}
      jump={jump}
      actions={actions}
      width={frame.width}
    />
  );
}
