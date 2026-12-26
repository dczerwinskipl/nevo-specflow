import { describe, expect, it } from 'vitest';
import { artifactAddress, namesArtifactHandOver, parseArtifactHandOver } from './artifacts';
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

describe('parseArtifactHandOver', () => {
  const named = { artifactId: id, version: 2 };

  it.each([
    [`${id}@2=mock.html`, { ...named, path: 'mock.html' }],
    [`${id}@2=mocks/mock.html:ux-mock`, { ...named, path: 'mocks/mock.html', type: 'ux-mock' }],
    [`${artifactAddress(id, 2)}=mock.html`, { ...named, path: 'mock.html' }],
  ])('reads %s', (reference, expected) => {
    expect(parseArtifactHandOver(reference)).toEqual(expected);
    expect(namesArtifactHandOver(reference)).toBe(true);
  });

  it.each([
    `${id}=mock.html`,
    `${id}@0=mock.html`,
    `${id}@2=`,
    `${id}@2=mock.html:`,
    `${id}@2=mock.html:UX mock`,
    `${id}@2=C:/mock.html`,
    `see ${id}@2=mock.html`,
    `${id}@2=mock.html:UX`,
    `${id}@2=mock.html:ux_mock`,
    `${id}@v2=mock.html`,
    `${id}@latest=mock.html`,
    `${id.replace('1', 'A')}@2=mock.html`,
    `${id}@2 = mock.html`,
    `${id} @2=mock.html`,
    `${id}@2= mock.html`,
    `![Mock](artifact:${id}@2)=mock.html:ux`,
    `${id.slice(0, -1)}@2=mock.html:ux`,
    `${id.slice(0, 8)}@2=mock.html:ux`,
  ])('recognises the mistake in %s', (reference) => {
    expect(parseArtifactHandOver(reference)).toBeUndefined();
    expect(namesArtifactHandOver(reference)).toBe(true);
  });

  it.each([
    artifactAddress(id, 2),
    `![Mock](${artifactAddress(id, 2)})`,
    `https://example.test/${id}?view=1`,
    `https://example.test/?item=${id}&view=1`,
    `docs/${id}.md`,
    `${id}.log?view=1`,
    `${artifactAddress(id, 2)} (accepted, viewport=390)`,
    `![Mock](${artifactAddress(id, 2)}) https://example.test/?view=1`,
    'src/reschedule.ts',
    'retries=3',
  ])('leaves %s as plain text', (reference) => {
    expect(parseArtifactHandOver(reference)).toBeUndefined();
    expect(namesArtifactHandOver(reference)).toBe(false);
  });
});
