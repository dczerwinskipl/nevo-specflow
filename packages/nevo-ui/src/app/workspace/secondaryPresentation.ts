import {
  createContext,
  useCallback,
  useContext,
  useId,
  useLayoutEffect,
  useMemo,
  useState,
} from 'react';

/**
 * What the shown Secondary screen asks of the workspace's presentation (workspace-dynamic-split.md
 * §4.4). A request, not a width: `AppWorkspace` stays the only place that decides pixels, and it
 * honours a request only on a split layout (stacked layouts already show the Secondary over the
 * whole workspace).
 */
export interface SecondaryPresentationRequest {
  /**
   * The widest Secondary the layout allows while this screen is shown: with `split="dynamic"` the
   * widest share that keeps Primary at its minimum width, with a fixed split the `secondary`
   * preset. A splitter adjustment made while the screen is shown wins for that screen.
   */
  wide?: boolean;
  /**
   * Primary is hidden (kept mounted, its state intact) and the Secondary, its tab strip included,
   * takes the whole workspace. The previous split comes back as soon as no shown screen asks.
   */
  primaryHidden?: boolean;
}

/** The requests of every screen currently mounted in the shown Secondary, combined. */
export interface ResolvedSecondaryPresentation {
  wide: boolean;
  primaryHidden: boolean;
}

interface SecondaryPresentationRegistry {
  /** Registers one screen's request; the returned function withdraws it. */
  register: (id: string, request: ResolvedSecondaryPresentation) => () => void;
}

export const SecondaryPresentationContext = createContext<SecondaryPresentationRegistry | null>(
  null,
);

const NO_PRESENTATION_REQUEST: ResolvedSecondaryPresentation = {
  wide: false,
  primaryHidden: false,
};

/** Pure: any shown screen asking for a behaviour turns it on. */
export function combineSecondaryPresentationRequests(
  requests: Iterable<ResolvedSecondaryPresentation>,
): ResolvedSecondaryPresentation {
  let wide = false;
  let primaryHidden = false;
  for (const request of requests) {
    wide ||= request.wide;
    primaryHidden ||= request.primaryHidden;
  }

  return wide || primaryHidden ? { wide, primaryHidden } : NO_PRESENTATION_REQUEST;
}

/**
 * `AppWorkspace`'s side: the registry it provides around the shown Secondary surface and the
 * combined request of what is mounted there. A request lives exactly as long as the screen that
 * made it is mounted, so switching tabs, closing, popping, a scope change and unmounting the host
 * all withdraw it without a separate restore path.
 */
export function useSecondaryPresentationRegistry(): {
  registry: SecondaryPresentationRegistry;
  presentation: ResolvedSecondaryPresentation;
} {
  const [requests, setRequests] = useState<ReadonlyMap<string, ResolvedSecondaryPresentation>>(
    () => new Map(),
  );
  const register = useCallback((id: string, request: ResolvedSecondaryPresentation) => {
    setRequests((current) => new Map(current).set(id, request));

    return () =>
      setRequests((current) => {
        if (!current.has(id)) {
          return current;
        }

        const next = new Map(current);
        next.delete(id);

        return next;
      });
  }, []);
  const registry = useMemo<SecondaryPresentationRegistry>(() => ({ register }), [register]);

  return { registry, presentation: combineSecondaryPresentationRequests(requests.values()) };
}

/**
 * A Secondary screen asks the workspace for a presentation while it is mounted (see
 * `SecondaryPresentationRequest`). Declarative: pass the current wish on every render, for
 * example `useSecondaryPresentation({ primaryHidden: fullWidth })` behind a pressed toggle. The
 * request ends when the screen unmounts (another tab, Back, Close, scope change) or stops asking,
 * and the workspace then shows its previous split. Offer a control for it only where the layout
 * splits (`useWorkspaceLayout().mode === 'split'`); on a stacked layout the request is ignored.
 * Outside an `AppWorkspace` Secondary it does nothing. A screen that always opens wide declares
 * `opensWide` on its `SecondaryScreenDefinition` instead.
 */
export function useSecondaryPresentation(request: SecondaryPresentationRequest): void {
  const registry = useContext(SecondaryPresentationContext);
  const id = useId();
  const wide = request.wide === true;
  const primaryHidden = request.primaryHidden === true;

  // A layout effect, so the workspace re-renders with the request before the screen first paints:
  // a screen that opens wide never shows one frame at the previous width.
  useLayoutEffect(() => {
    if (!registry || (!wide && !primaryHidden)) {
      return;
    }

    return registry.register(id, { wide, primaryHidden });
  }, [registry, id, wide, primaryHidden]);
}
