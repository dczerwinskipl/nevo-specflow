import { describe, expect, it } from 'vitest';
import {
  addressSubject,
  afterVisit,
  type OpenSpecification,
  type VisitedLocation,
} from './openSpecification';
import { createOpenSpecificationStore } from './openSpecificationStore';

const at = (address: string, index = 1): VisitedLocation => ({
  pathname: address.split('?')[0]!,
  address,
  collection: 'current',
  index,
});
const documents: OpenSpecification = {
  specId: 'admission',
  collection: 'current',
  view: 'documents',
  address: '/specs/admission/documents?doc=ux',
  index: 1,
};

describe('the open Specification after a visit', () => {
  it('is the screen of the Specification, with its exact address', () => {
    expect(afterVisit(undefined, at(documents.address), 'unknown')).toEqual(documents);
    expect(afterVisit(undefined, at('/specs/admission'), 'unknown')?.view).toBe('overview');
    expect(afterVisit(undefined, at('/specs/admission/tasks/T-1'), 'unknown')?.view).toBe('task');
  });

  it('stays through Settings and Documentation', () => {
    expect(afterVisit(documents, at('/settings/git', 2), 'unknown')).toBe(documents);
    expect(afterVisit(documents, at('/docs', 3), 'unknown')).toBe(documents);
  });

  it('keeps the address but not the history entry once the history went before it', () => {
    expect(afterVisit(documents, at('/docs', 0), 'unknown')).toEqual({
      ...documents,
      index: undefined,
    });
  });

  it.each(['/', '/specs/new', '/specs/new/agent', '/sessions/new'])('ends at %s', (address) => {
    expect(afterVisit(documents, at(address, 2), 'unknown')).toBeUndefined();
  });

  it('follows a Session to its Specification, and ends at one without', () => {
    const session = at('/sessions/s-1', 2);
    expect(
      afterVisit(documents, session, { specId: 'billing', collection: 'archive' }),
    ).toMatchObject({ specId: 'billing', collection: 'archive', view: 'session' });
    expect(afterVisit(documents, session, 'none')).toBeUndefined();
  });

  it('is only the Session’s own while the Specification of a Session is not known', () => {
    const billing = afterVisit(undefined, at('/sessions/s-1'), {
      specId: 'billing',
      collection: 'current',
    });

    expect(afterVisit(billing, at('/sessions/s-1'), 'unknown')).toBe(billing);
    expect(afterVisit(billing, at('/sessions/s-2', 2), 'unknown')).toBeUndefined();
    expect(afterVisit(documents, at('/sessions/s-1', 2), 'unknown')).toBeUndefined();
  });
});

describe('what an address is about', () => {
  it('is a Specification or a Session, never one that is only being created', () => {
    expect(addressSubject('/specs/a%20b/tasks/T-1')).toEqual({ specId: 'a b', view: '/tasks/T-1' });
    expect(addressSubject('/specs/100%')).toEqual({ specId: '100%', view: '' });
    expect(addressSubject('/sessions/s-1')).toEqual({ sessionId: 's-1' });
    expect(addressSubject('/specs/new/agent')).toEqual({});
    expect(addressSubject('/sessions/new')).toEqual({});
    expect(addressSubject('/settings/git')).toEqual({});
  });
});

describe('the store of the open Specification', () => {
  const memory = (initial?: string) => {
    let value = initial ?? null;

    return {
      getItem: () => value,
      setItem: (_key: string, next: string) => {
        value = next;
      },
    };
  };

  it('survives a reload for the same user and is gone for another', () => {
    const storage = memory();
    const store = createOpenSpecificationStore(storage);
    store.belongTo('anna');
    store.set(documents);

    const reloaded = createOpenSpecificationStore(storage);
    reloaded.belongTo('anna');
    expect(reloaded.get()).toEqual(documents);
    reloaded.belongTo('jan');
    expect(reloaded.get()).toBeUndefined();
    expect(createOpenSpecificationStore(storage).get()).toBeUndefined();
  });

  it.each(['{', 'null', '{"open":{"specId":"a"}}'])('ignores a damaged entry %s', (value) => {
    expect(createOpenSpecificationStore(memory(value)).get()).toBeUndefined();
  });

  it('never leads out of the application', () => {
    const value = JSON.stringify({ open: { ...documents, address: '//example.com/specs/a' } });
    expect(createOpenSpecificationStore(memory(value)).get()).toBeUndefined();
  });
});
