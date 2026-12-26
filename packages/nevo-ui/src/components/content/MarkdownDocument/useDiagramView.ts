import {
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  type DragEvent,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
} from 'react';
import {
  boxCentre,
  clampView,
  fitScale,
  fitView,
  panBy,
  scaleRange,
  viewForKey,
  wholeScale,
  wholeView,
  zoomAt,
  zoomStep,
  type DiagramGeometry,
  type DiagramView,
  type Point,
  type Size,
} from './diagramView';

/** Space between the box edge and the drawing, in pixels. */
export const diagramInset = 12;

/** How far a pressed mouse or pen moves, in pixels, before the press is a drag and not a click. */
const dragThreshold = 4;

const sameView = (a: DiagramView, b: DiagramView) =>
  Math.abs(a.scale - b.scale) < 1e-4 && Math.abs(a.x - b.x) < 0.5 && Math.abs(a.y - b.y) < 0.5;

/** The user's view inside the present box. */
const shownView = (user: DiagramView | 'whole' | null, geometry: DiagramGeometry): DiagramView =>
  user === null
    ? fitView(geometry)
    : user === 'whole'
      ? wholeView(geometry)
      : clampView(user, geometry);

/**
 * Zoom and pan of one drawing in its viewport. The view is the opening one until the user zooms
 * or pans (so it follows a resize). Fit returns to it inline; full screen it shows the whole
 * drawing, however small, and also follows a resize (a turned phone). Ctrl/Cmd + wheel and pinch zoom; a pointer
 * drag or two fingers pan. Inline, plain wheel and one-finger touch are left to the page; full
 * screen (`window`), where there is no page to scroll, one finger pans the drawing too.
 * `onTap`: a finger tapped the drawing, not a link in it.
 */
export function useDiagramView(content: Size, mode: 'inline' | 'window', onTap?: () => void) {
  const [viewport, setViewport] = useState<HTMLDivElement | null>(null);
  const [measured, setMeasured] = useState<Size>({ width: 0, height: 0 });
  /** The user's view; `null` while the diagram shows its opening view, `whole` after Fit. */
  const [userView, setUserView] = useState<DiagramView | 'whole' | null>(null);

  useLayoutEffect(() => {
    if (!viewport) {
      return undefined;
    }

    const measure = () =>
      setMeasured((current) => {
        const next = { width: viewport.clientWidth, height: viewport.clientHeight };

        return current.width === next.width && current.height === next.height ? current : next;
      });
    measure();
    // A new width changes the inline viewport's own height: measuring in the observer callback
    // would resize the observed element within the same frame (a ResizeObserver loop), so the
    // measurement waits for the next frame.
    let frame: number | undefined;
    const observer = new ResizeObserver(() => {
      frame ??= requestAnimationFrame(() => {
        frame = undefined;
        measure();
      });
    });
    observer.observe(viewport);

    return () => {
      observer.disconnect();
      if (frame !== undefined) {
        cancelAnimationFrame(frame);
      }
    };
  }, [viewport]);

  const inner = {
    width: Math.max(0, measured.width - 2 * diagramInset),
    height: Math.max(0, measured.height - 2 * diagramInset),
  };
  const fit = fitScale(content, inner, mode);
  // Inline, the box is as tall as the fitted drawing; full screen, it is the window's.
  const geometry: DiagramGeometry = {
    content,
    box: mode === 'inline' ? { width: inner.width, height: content.height * fit } : inner,
    fit,
    ...(mode === 'window' ? { whole: wholeScale(content, inner) } : {}),
  };
  const view = shownView(userView, geometry);
  const range = scaleRange(geometry);

  // The gesture listeners read the latest geometry; it is refreshed after every render.
  const geometryRef = useRef(geometry);
  useLayoutEffect(() => {
    geometryRef.current = geometry;
  });

  const update = useCallback((next: (current: DiagramView, g: DiagramGeometry) => DiagramView) => {
    setUserView((previous) => {
      const g = geometryRef.current;
      const result = next(shownView(previous, g), g);

      // Back at a view that follows the box.
      return sameView(result, fitView(g))
        ? null
        : sameView(result, wholeView(g))
          ? 'whole'
          : result;
    });
  }, []);

  const showFit = useCallback(() => update((_, g) => wholeView(g)), [update]);
  const zoomIn = useCallback(
    () => update((current, g) => zoomAt(current, zoomStep, boxCentre(g), g)),
    [update],
  );
  const zoomOut = useCallback(
    () => update((current, g) => zoomAt(current, 1 / zoomStep, boxCentre(g), g)),
    [update],
  );

  // Ctrl/Cmd + wheel and two-finger touch need non-passive listeners to keep the page still.
  useLayoutEffect(() => {
    if (!viewport) {
      return undefined;
    }

    const local = (clientX: number, clientY: number): Point => {
      const rect = viewport.getBoundingClientRect();

      return { x: clientX - rect.left - diagramInset, y: clientY - rect.top - diagramInset };
    };

    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) {
        return;
      }

      event.preventDefault();
      const point = local(event.clientX, event.clientY);
      update((current, g) => zoomAt(current, Math.exp(-event.deltaY * 0.0015), point, g));
    };

    // Only fingers that started on the drawing count, so a finger resting on a control does not turn
    // a one-finger pan into a pinch. Not `targetTouches`: two fingers on two shapes of the drawing
    // have two targets, and each would count alone.
    const fingersOn = (event: TouchEvent) =>
      [...event.touches].filter((touch) => viewport.contains(touch.target as Node));
    let pinch: { distance: number; middle: Point } | undefined;
    /** Full screen only: the last point of a one-finger pan. */
    let finger: Point | undefined;
    const oneFinger = (touches: Touch[]) =>
      mode === 'window' && touches.length === 1
        ? local(touches[0]!.clientX, touches[0]!.clientY)
        : undefined;
    const twoFingers = (touches: Touch[]) => {
      const [a, b] = [touches[0]!, touches[1]!];

      return {
        distance: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY),
        middle: local((a.clientX + b.clientX) / 2, (a.clientY + b.clientY) / 2),
      };
    };

    const onTouchStart = (event: TouchEvent) => {
      const fingers = fingersOn(event);
      pinch = fingers.length === 2 ? twoFingers(fingers) : undefined;
      finger = oneFinger(fingers);
    };

    const onTouchMove = (event: TouchEvent) => {
      const fingers = fingersOn(event);
      const from = finger;
      if (from && fingers.length === 1) {
        event.preventDefault();
        const to = oneFinger(fingers)!;
        finger = to;
        update((current, g) => panBy(current, to.x - from.x, to.y - from.y, g));

        return;
      }

      if (fingers.length !== 2 || !pinch) {
        return;
      }

      event.preventDefault();
      const start = pinch;
      const now = twoFingers(fingers);
      pinch = now;
      // Zoom about where the fingers were, then follow them: the content under them stays put.
      update((current, g) =>
        panBy(
          zoomAt(current, now.distance / start.distance, start.middle, g),
          now.middle.x - start.middle.x,
          now.middle.y - start.middle.y,
          g,
        ),
      );
    };

    // Lifting one of two fingers continues as a one-finger pan from where that finger is.
    const onTouchEnd = (event: TouchEvent) => {
      const fingers = fingersOn(event);
      pinch = fingers.length === 2 ? twoFingers(fingers) : undefined;
      finger = oneFinger(fingers);
    };

    viewport.addEventListener('wheel', onWheel, { passive: false });
    viewport.addEventListener('touchstart', onTouchStart, { passive: true });
    viewport.addEventListener('touchmove', onTouchMove, { passive: false });
    viewport.addEventListener('touchend', onTouchEnd);
    viewport.addEventListener('touchcancel', onTouchEnd);

    return () => {
      viewport.removeEventListener('wheel', onWheel);
      viewport.removeEventListener('touchstart', onTouchStart);
      viewport.removeEventListener('touchmove', onTouchMove);
      viewport.removeEventListener('touchend', onTouchEnd);
      viewport.removeEventListener('touchcancel', onTouchEnd);
    };
  }, [viewport, update, mode]);

  // A mouse or pen drag pans; touch has its own listeners above. The pointer is captured only once it
  // moves: a capture on the press would take the click away from a link of the drawing.
  const drag = useRef<{ id: number; x: number; y: number; moved: boolean } | undefined>(undefined);
  const pressedBy = useRef<string | undefined>(undefined);
  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    pressedBy.current = event.pointerType;
    if (event.pointerType === 'touch' || event.button !== 0) {
      return;
    }

    drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, moved: false };
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const start = drag.current;
    if (start?.id !== event.pointerId) {
      return;
    }

    if (!start.moved) {
      if (event.buttons === 0) {
        // Released outside the box before the pointer was captured.
        drag.current = undefined;

        return;
      }

      if (Math.hypot(event.clientX - start.x, event.clientY - start.y) < dragThreshold) {
        return;
      }

      event.currentTarget.setPointerCapture(event.pointerId);
    }

    drag.current = { id: start.id, x: event.clientX, y: event.clientY, moved: true };
    update((current, g) => panBy(current, event.clientX - start.x, event.clientY - start.y, g));
  };

  const onPointerEnd = (event: PointerEvent<HTMLDivElement>) => {
    if (drag.current?.id === event.pointerId) {
      drag.current = undefined;
    }
  };

  // The browser's own drag of a link would end the pan.
  const onDragStart = (event: DragEvent<HTMLDivElement>) => event.preventDefault();

  // The browser tells a tap from a scroll and a pinch: neither ends in a click.
  const onClick = (event: MouseEvent<HTMLDivElement>) => {
    if (pressedBy.current === 'touch' && !(event.target as Element).closest('a')) {
      onTap?.();
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey) {
      return;
    }

    const next = viewForKey(event.key, view, geometry);
    // An arrow that cannot move the view (the fitted drawing) keeps scrolling the page.
    if (
      next === undefined ||
      (event.key.startsWith('Arrow') && next !== 'fit' && sameView(next, view))
    ) {
      return;
    }

    event.preventDefault();
    if (next === 'fit') {
      showFit();
    } else {
      update(() => next);
    }
  };

  return {
    view,
    mode,
    /** The box height inline (the fitted drawing plus the inset); full screen it fills. */
    height: mode === 'inline' ? geometry.box.height + 2 * diagramInset : undefined,
    pannable:
      content.width * view.scale > geometry.box.width + 0.5 ||
      content.height * view.scale > geometry.box.height + 0.5,
    fitted: sameView(view, wholeView(geometry)),
    canZoomIn: view.scale < range.max - 1e-4,
    canZoomOut: view.scale > range.min + 1e-4,
    zoomIn,
    zoomOut,
    showFit,
    viewportRef: setViewport,
    viewportProps: {
      onClick,
      onDragStart,
      onKeyDown,
      onPointerDown,
      onPointerMove,
      onPointerUp: onPointerEnd,
      onPointerCancel: onPointerEnd,
    },
  };
}
