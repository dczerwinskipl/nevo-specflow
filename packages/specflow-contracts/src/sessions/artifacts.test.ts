import { describe, expect, it } from 'vitest';
import { sessionValidators } from './validation';

const id = '10000000-0000-4000-8000-000000000001';
const other = '10000000-0000-4000-8000-000000000002';
const artifact = {
  artifactId: id,
  type: 'mermaid',
  title: 'Order flow',
  version: 2,
  mediaType: 'text/vnd.mermaid',
  bytes: 24,
  createdAt: '2026-01-02T10:00:00.000Z',
};

describe('Session artifact reads', () => {
  it('lists an artifact with the Sessions that keep it, never by a bare identifier', () => {
    const listed = (more: object) =>
      sessionValidators.artifacts({ items: [{ ...artifact, ...more }] });
    expect(listed({ otherSessions: { count: 0 } })).toBe(true);
    expect(
      listed({
        sourceSession: { sessionId: other, title: 'Checkout' },
        otherSessions: { count: 2, title: 'Checkout' },
      }),
    ).toBe(true);
    expect(listed({})).toBe(false);
    expect(listed({ otherSessions: { count: 1, sessionIds: [other] } })).toBe(false);
  });

  it('reads one version with every version of the artifact and text only where it has one', () => {
    const versions = [
      { version: 2, createdAt: artifact.createdAt },
      { version: 1, createdAt: '2026-01-01T10:00:00.000Z' },
    ];
    expect(sessionValidators.artifactVersion({ artifact, versions, text: 'flowchart LR' })).toBe(
      true,
    );
    const image = { ...artifact, type: 'image', mediaType: 'image/png' };
    expect(sessionValidators.artifactVersion({ artifact: image, versions })).toBe(true);
    expect(sessionValidators.artifactVersion({ artifact, versions, digest: 'a' })).toBe(false);
  });

  it('announces a change of one artifact', () => {
    const event = { sessionId: id, eventSeq: 4, kind: 'artifacts', changes: { artifactId: other } };
    expect(sessionValidators.event(event)).toBe(true);
    expect(sessionValidators.event({ ...event, changes: {} })).toBe(false);
  });
});
