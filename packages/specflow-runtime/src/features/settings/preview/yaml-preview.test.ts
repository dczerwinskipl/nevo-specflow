import { describe, expect, it } from 'vitest';

import { hideUrlCredentials } from './redact';
import { yamlPreview } from './yaml-preview';

const SHAPE = {
  server: { url: 'address', users: 'elsewhere', tags: 'text', key: 'secret' },
  grants: [{ role: 'text' }],
} as const;

const preview = (project: unknown) => yamlPreview({ project }, SHAPE).project;

describe('YAML preview', () => {
  it('hides every key that is not listed, its name included, and keeps several apart', () => {
    expect(
      preview({
        server: { tags: ['a', 1], token: 's3cret', nested: { deep: ['s3cret'] } },
        grants: [{ role: 'admin', key: 's3cret' }],
      }),
    ).toBe(
      'server:\n  tags:\n    - a\n    - 1\n  <hidden>: <hidden>\n  <hidden> 2: <hidden>\ngrants:\n  - role: admin\n    <hidden>: <hidden>\n',
    );
  });

  it('names a known secret and hides its value', () => {
    expect(preview({ server: { key: 's3cret' } })).toBe('server:\n  key: <hidden>\n');
  });

  it('hides a listed value of an unexpected shape', () => {
    expect(preview({ server: { tags: [{ token: 's3cret' }] }, grants: { token: 's3cret' } })).toBe(
      'server:\n  tags:\n    - <hidden>\ngrants: <hidden>\n',
    );
  });

  it.each(['https://user:s3cret@host', 'https://host/?key=s3cret', 'user:s3cret@host'])(
    'hides the address %s',
    (url) => {
      expect(preview({ server: { url } })).toBe('server:\n  url: <hidden>\n');
    },
  );

  it('leaves out settings of other pages and a file that sets nothing here', () => {
    expect(preview({ server: { users: { a: 1 } }, other: 's3cret' })).toBeUndefined();
    expect(yamlPreview({ project: {} }, SHAPE)).toEqual({});
  });

  it('removes URL credentials from any text', () => {
    expect(hideUrlCredentials('See https://me:s3cret@host/a and mail me@host.')).toBe(
      'See https://<hidden>@host/a and mail me@host.',
    );
  });
});
