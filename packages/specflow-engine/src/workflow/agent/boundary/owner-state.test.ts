import { describe, expect, it } from 'vitest';

import { assertNoOwnerWork, type AttributionFacts } from './attribution';
import { assertOwnerStateCommittable } from './index';

const NOTE = 'specs/active/s/.execution/notes/0b9a8c7d-6e5f-4a3b-9c2d-1e0f9a8b7c6d.yaml';
const RUN = 'specs/active/s/.execution/tasks/a.yaml';

const facts = (paths: readonly string[]): AttributionFacts => ({
  incomplete: false,
  paths: paths.map((path) => ({
    path,
    sha256: 'a'.repeat(64),
    added: true,
    area: { kind: 'engine' as const },
  })),
});

describe("the owner's workflow state a new agent attempt starts from", () => {
  it('is never blocked by an agent note an ended attempt left (ADR 0031), which Hand to agent still allows', () => {
    const dirty = facts([NOTE]);

    expect(() => assertOwnerStateCommittable(dirty, [NOTE], [])).not.toThrow();
    expect(() => assertNoOwnerWork(dirty, [NOTE])).not.toThrow();
    // Other owner state its commit does not take still refuses the start.
    expect(() => assertOwnerStateCommittable(facts([NOTE, RUN]), [NOTE, RUN], [])).toThrow(
      expect.objectContaining({ code: 'WORKFLOW_OWNER_STATE_UNCOMMITTED' }),
    );
  });
});
