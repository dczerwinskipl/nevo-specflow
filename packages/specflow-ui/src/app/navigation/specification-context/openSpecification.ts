import type { ParseKeys } from 'i18next';

type Collection = 'current' | 'archive';

/** The screens of a Specification that Settings and Documentation lead back to, by name. */
export const openSpecificationViews = {
  overview: 'specification.viewOverview',
  sessions: 'specification.viewSessions',
  tasks: 'specification.viewTasks',
  documents: 'specification.viewDocuments',
  notes: 'specification.viewNotes',
  changes: 'specification.changesHeading',
  repository: 'specification.viewRepository',
  ci: 'specification.viewCi',
  task: 'applicationNavigation.taskPage',
  session: 'managedSession.title',
} as const satisfies Record<string, ParseKeys>;
export type OpenSpecificationView = keyof typeof openSpecificationViews;

/** The Specification the tab works in, and the screen of it that was open last. */
export interface OpenSpecification {
  readonly specId: string;
  readonly collection: Collection;
  readonly view: OpenSpecificationView;
  /** The address of that screen: path, search and hash. */
  readonly address: string;
  /**
   * The history entry of that visit, while it is still behind the current one: Back steps there,
   * so the screen returns as it was left.
   */
  readonly index?: number;
}

/** What the store needs to know of a location. */
export interface VisitedLocation {
  readonly pathname: string;
  readonly address: string;
  readonly collection: Collection;
  readonly index: number | undefined;
}

/**
 * The Specification a Session belongs to; `none`: it has none, or not one the user may open;
 * `unknown`: not read yet, or the read failed.
 */
export type SessionHome =
  { readonly specId: string; readonly collection: Collection } | 'none' | 'unknown';

function viewOf(path: string): OpenSpecificationView {
  const [view, item] = path.split('/').filter(Boolean);
  if (view === 'tasks' && item !== undefined) {
    return 'task';
  }

  return view !== undefined && Object.hasOwn(openSpecificationViews, view)
    ? (view as OpenSpecificationView)
    : 'overview';
}

/** Create and New session: about no Specification and no Session yet. */
const createFlow = /^\/(?:specs|sessions)\/new(?:\/|$)/;

function decoded(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

/** The Specification (with the path inside it) or the Session an address is about, if either. */
export interface AddressSubject {
  readonly specId?: string;
  readonly view?: string;
  readonly sessionId?: string;
}

/**
 * Read from the address itself: the router's matches still describe the previous screen while the
 * next one loads, so an address and a match may belong to two different moments.
 */
export function addressSubject(pathname: string): AddressSubject {
  const [, area, id, view = ''] = /^\/(specs|sessions)\/([^/]+)(\/.*)?$/.exec(pathname) ?? [];
  if (area === undefined || id === undefined || createFlow.test(pathname)) {
    return {};
  }

  return area === 'specs' ? { specId: decoded(id), view } : { sessionId: decoded(id) };
}

/**
 * The open Specification after a visit (settings.md "The open Specification"). A screen of a
 * Specification, or of one of its Sessions, is the one to return to; the list, Create and a Session
 * without a Specification end it, and so does another Session while its Specification is not known;
 * every other screen leaves it as it is.
 */
export function afterVisit(
  open: OpenSpecification | undefined,
  location: VisitedLocation,
  sessionHome: SessionHome,
): OpenSpecification | undefined {
  const { pathname, address, collection, index } = location;
  const visit = (specId: string, view: OpenSpecificationView, of: Collection) => ({
    specId,
    collection: of,
    view,
    address,
    ...(index === undefined ? {} : { index }),
  });
  if (pathname === '/' || createFlow.test(pathname)) {
    return undefined;
  }

  const { specId, view, sessionId } = addressSubject(pathname);
  if (specId !== undefined) {
    return visit(specId, viewOf(view ?? ''), collection);
  }

  if (sessionId !== undefined) {
    if (sessionHome === 'unknown') {
      // Only this Session's own Specification may stay (a reload of it).
      return open?.address.split(/[?#]/)[0] === pathname ? open : undefined;
    }

    return sessionHome === 'none'
      ? undefined
      : visit(sessionHome.specId, 'session', sessionHome.collection);
  }

  // The visit is no longer behind this entry (a Back passed it): only its address still holds.
  if (open?.index !== undefined && index !== undefined && index <= open.index) {
    return { ...open, index: undefined };
  }

  return open;
}
