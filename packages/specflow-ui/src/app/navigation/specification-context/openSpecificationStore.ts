import { openSpecificationViews, type OpenSpecification } from './openSpecification';

type SessionStore = Pick<Storage, 'getItem' | 'setItem'>;

/**
 * The Specification this browser tab works in, kept across a reload and never shared with another
 * tab. Only Settings and Documentation read it, to lead back to it: it is not a "last opened
 * Specification".
 */
export interface OpenSpecificationStore {
  readonly get: () => OpenSpecification | undefined;
  readonly set: (next: OpenSpecification | undefined) => void;
  /** Whose tab it is now (also after a sign-in elsewhere): another user's Specification is gone. */
  readonly belongTo: (user: string) => void;
  readonly subscribe: (listener: () => void) => () => void;
}

const storageKey = 'specflow.navigation.open-specification.v1';

interface Stored {
  readonly user?: string;
  readonly open?: OpenSpecification;
}

const record = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};

/** A damaged entry is ignored; an address that is not of this application is never followed. */
function load(storage: SessionStore | undefined): Stored {
  try {
    const stored = record(JSON.parse(storage?.getItem(storageKey) ?? 'null'));
    const user = typeof stored.user === 'string' ? stored.user : undefined;
    const open = parseOpen(record(stored.open));

    return { ...(user === undefined ? {} : { user }), ...(open ? { open } : {}) };
  } catch {
    return {};
  }
}

function parseOpen({
  specId,
  collection,
  view,
  address,
  index,
}: Record<string, unknown>): OpenSpecification | undefined {
  return typeof specId === 'string' &&
    specId !== '' &&
    typeof view === 'string' &&
    Object.hasOwn(openSpecificationViews, view) &&
    typeof address === 'string' &&
    /^\/(?:specs|sessions)\//.test(address)
    ? {
        specId,
        collection: collection === 'archive' ? 'archive' : 'current',
        view: view as OpenSpecification['view'],
        address,
        ...(typeof index === 'number' ? { index } : {}),
      }
    : undefined;
}

function save(storage: SessionStore | undefined, value: Stored): void {
  try {
    storage?.setItem(storageKey, JSON.stringify(value));
  } catch {
    // Storage full or blocked: the value still holds for this page.
  }
}

const browserSessionStorage = (): SessionStore | undefined => {
  try {
    return typeof window === 'undefined' ? undefined : window.sessionStorage;
  } catch {
    return undefined;
  }
};

export function createOpenSpecificationStore(
  storage: SessionStore | undefined = browserSessionStorage(),
): OpenSpecificationStore {
  let { user, open } = load(storage);
  const listeners = new Set<() => void>();
  const write = (next: OpenSpecification | undefined) => {
    open = next;
    save(storage, { user, open });
    listeners.forEach((listener) => listener());
  };

  return {
    get: () => open,
    set: (next) => {
      if (JSON.stringify(next) !== JSON.stringify(open)) {
        write(next);
      }
    },
    belongTo: (next) => {
      if (next !== user) {
        user = next;
        write(undefined);
      }
    },
    subscribe: (listener) => {
      listeners.add(listener);

      return () => void listeners.delete(listener);
    },
  };
}

/** The store of this browser tab. */
export const openSpecificationStore: OpenSpecificationStore = createOpenSpecificationStore();
