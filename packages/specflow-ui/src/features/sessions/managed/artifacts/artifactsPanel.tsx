import { createContext, useContext, useMemo, useRef, useState, type ReactNode } from 'react';

export interface ShownArtifact {
  readonly artifactId: string;
  readonly version: number;
  readonly title: string;
}

/**
 * What the panel's one Artifacts tab shows. It outlives the tab's screens, which are unmounted
 * while another tab is active.
 */
export interface ArtifactsPanel {
  readonly shown: ShownArtifact | undefined;
  readonly show: (artifact: ShownArtifact) => void;
  /** Asks the tab, open or about to open, for its list or for the shown artifact. */
  readonly request: (level: 'list' | 'artifact') => void;
  /** Changes with every request. */
  readonly requested: number;
  /** The level asked for, once. */
  readonly takeRequest: () => 'list' | 'artifact' | undefined;
}

const ArtifactsPanelContext = createContext<ArtifactsPanel | undefined>(undefined);

export function useArtifactsPanel(): ArtifactsPanel | undefined {
  return useContext(ArtifactsPanelContext);
}

export function ArtifactsPanelProvider({ children }: { children: ReactNode }) {
  const [shown, show] = useState<ShownArtifact>();
  const [requested, setRequested] = useState(0);
  const level = useRef<'list' | 'artifact' | undefined>(undefined);
  const panel = useMemo<ArtifactsPanel>(
    () => ({
      shown,
      show,
      requested,
      request: (next) => {
        level.current = next;
        setRequested((count) => count + 1);
      },
      takeRequest: () => {
        const taken = level.current;
        level.current = undefined;

        return taken;
      },
    }),
    [shown, requested],
  );

  return <ArtifactsPanelContext.Provider value={panel}>{children}</ArtifactsPanelContext.Provider>;
}
