import {
  createContext,
  useCallback,
  useLayoutEffect,
  useMemo,
  useState,
  type ComponentType,
} from 'react';

interface PortalOpenContext {
  open: boolean;
  register: (prepare: () => void) => () => void;
}
export const PortalOpenState = createContext<PortalOpenContext | undefined>(undefined);

interface OpenProps {
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
}

/** Prepare source snapshots before the primitive mounts an opening panel, including defaultOpen. */
export function withPortalOpenState<Props extends OpenProps>(Root: ComponentType<Props>) {
  function ScopedRoot(props: Props) {
    const { open: controlledOpen, onOpenChange: notify } = props;
    const [uncontrolledOpen, setUncontrolledOpen] = useState(props.defaultOpen ?? false);
    const requestedOpen = props.open ?? uncontrolledOpen;
    const [prepared, setPrepared] = useState(false);
    const [sources] = useState(() => new Set<() => void>());
    const register = useCallback(
      (prepare: () => void) => {
        sources.add(prepare);

        return () => {
          sources.delete(prepare);
        };
      },
      [sources],
    );
    const onOpenChange = useCallback(
      (next: boolean) => {
        if (controlledOpen === undefined) {
          setUncontrolledOpen(next);
        }

        notify?.(next);
      },
      [controlledOpen, notify],
    );

    useLayoutEffect(() => {
      if (requestedOpen) {
        for (const prepare of sources) {
          prepare();
        }
      }

      setPrepared(requestedOpen);
    }, [requestedOpen, sources]);
    const open = requestedOpen && prepared;
    const value = useMemo(() => ({ open, register }), [open, register]);

    return (
      <PortalOpenState.Provider value={value}>
        <Root {...props} open={open} onOpenChange={onOpenChange} />
      </PortalOpenState.Provider>
    );
  }

  ScopedRoot.displayName = Root.displayName ?? 'ScopedOverlayRoot';

  return ScopedRoot;
}
