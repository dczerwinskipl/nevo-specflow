import { createContext, useContext, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { textMeasurer } from '../../../../shared/text-measure/measureText';
import { folderOf, nameOf, shortenFolder, shortenName } from './pathShortening';

/** Space between the folder and the file name on one line, in px. */
const FOLDER_GAP = 6;
/** The header row's gap before the counts, and between their two sides, in px. */
const COUNTS_GAP = 8;
const COUNTS_INNER_GAP = 6;

type Measure = (text: string) => number;

/** What of a file takes room in its row. */
interface Fitted {
  readonly path: string;
  readonly additions?: number;
  readonly deletions?: number;
}

/**
 * What every file header needs to fit its path, measured once for the whole list: all headers
 * share one width, so one header is read (once per width and layout) instead of each header
 * observing its own size and reading its own fonts. A header's path box is the row's width less
 * the row's fixed parts and its own counts, which are measured in the counts' font.
 */
export interface PathFit {
  readonly oneLine: boolean;
  readonly boxWidth: (file: Fitted) => number;
  readonly measureFolder: Measure;
  readonly measureName: Measure;
}

/** `undefined`: no cards around it, the row measures itself. */
const PathFitContext = createContext<PathFit | null | undefined>(undefined);

export const PathFitProvider = PathFitContext.Provider;

/**
 * Reads the list's first header after each change of the list's width or layout. Null until a
 * header is laid out (headers then show the whole path, clipped by CSS) and where no canvas exists.
 */
export function usePathFit(
  list: HTMLElement | null,
  width: number,
  narrow: boolean,
  headers: number,
): PathFit | null {
  const [fit, setFit] = useState<PathFit | null>(null);
  const hasHeaders = headers > 0;

  useLayoutEffect(() => {
    const header = list?.querySelector<HTMLElement>('[data-changes-file-header]');
    const box = header?.querySelector<HTMLElement>('[data-changes-path-box]');
    const name = header?.querySelector<HTMLElement>('[data-changes-name]');
    const mono =
      list?.querySelector<HTMLElement>('[data-changes-folder]') ??
      header?.querySelector<HTMLElement>('[data-changes-counts]');
    if (!header || !box || !name || width === 0) {
      setFit(null);

      return;
    }

    const measureName = textMeasurer(name);
    const measureMono = mono ? textMeasurer(mono) : null;
    if (!measureName || !measureMono) {
      setFit(null);

      return;
    }

    const counts = header.querySelector<HTMLElement>('[data-changes-counts]');
    const rowWidth = header.getBoundingClientRect().width;
    const fixed =
      rowWidth -
      box.getBoundingClientRect().width -
      (counts ? counts.getBoundingClientRect().width + COUNTS_GAP : 0);
    const countsWidth = ({ additions = 0, deletions = 0 }: Fitted) => {
      const sides = [
        additions > 0 ? `+${String(additions)}` : '',
        deletions > 0 ? `−${String(deletions)}` : '',
      ].filter(Boolean);

      return sides.length === 0
        ? 0
        : sides.reduce((sum, side) => sum + measureMono(side), 0) +
            (sides.length - 1) * COUNTS_INNER_GAP +
            COUNTS_GAP;
    };

    setFit({
      oneLine: !narrow,
      boxWidth: (file) => rowWidth - fixed - countsWidth(file),
      measureFolder: measureMono,
      measureName,
    });
    // `hasHeaders`: the first header appears with the list.
  }, [list, width, narrow, hasHeaders]);

  return fit;
}

interface Tight extends Pick<PathFit, 'measureFolder' | 'measureName'> {
  readonly width: number;
}

/**
 * Of a row outside the cards: the width of its line and how its texts measure, only once they do not
 * fit, so that a list of short paths measures nothing. `kind`: another one is another element.
 */
function useTight<Element extends HTMLElement>(kind: string | undefined) {
  const ref = useRef<Element | null>(null);
  const [tight, setTight] = useState<Tight | undefined>(undefined);

  useLayoutEffect(() => {
    const line = ref.current;
    if (!line || kind === undefined) {
      return undefined;
    }

    const texts = line.closest('[data-changes-two-lines]') ?? line;
    const name = texts.querySelector<HTMLElement>('[data-changes-name]') ?? line;
    const folder = texts.querySelector<HTMLElement>('[data-changes-folder]') ?? line;
    let measures: Pick<Tight, 'measureFolder' | 'measureName'> | undefined;
    const read = () => {
      const width = line.clientWidth;
      const isCut = [line, name, folder].some(
        ({ scrollWidth, clientWidth }) => scrollWidth > clientWidth,
      );
      if (width === 0 || (!measures && !isCut)) {
        return;
      }

      const measureName = textMeasurer(name);
      const measureFolder = textMeasurer(folder);
      measures ??= measureName && measureFolder ? { measureFolder, measureName } : undefined;
      setTight(measures && { ...measures, width });
    };

    read();
    if (typeof ResizeObserver === 'undefined') {
      return undefined;
    }

    // It reports the size once at the start, which was read already.
    let last = line.clientWidth;
    const observer = new ResizeObserver(() => {
      if (line.clientWidth !== last) {
        last = line.clientWidth;
        read();
      }
    });
    observer.observe(line);

    return () => observer.disconnect();
  }, [kind]);

  return { ref, tight };
}

/**
 * The folder and the name one row shows in its width: the whole path until it is measured. `ref` goes
 * on the line of the name; the cards of a list share one measure and leave it out.
 */
export function useFittedPath(file: Fitted, isOneLine: boolean, isInFolder: boolean) {
  const shared = useContext(PathFitContext);
  const { ref, tight } = useTight<HTMLSpanElement>(
    shared === undefined ? `${String(isOneLine)}:${String(isInFolder)}` : undefined,
  );

  return {
    ...useMemo(
      () =>
        fittedPath(
          shared ?? (tight ? { ...tight, oneLine: isOneLine, boxWidth: () => tight.width } : null),
          file,
          isInFolder,
        ),
      [shared, tight, isOneLine, file, isInFolder],
    ),
    ref,
  };
}

/** A folder alone on its line, shortened as in a row. */
export function useFittedFolder(folder: string) {
  const { ref, tight } = useTight<HTMLSpanElement>(folder);
  const text = useMemo(
    () =>
      tight ? shortenFolder(folder, (shown) => tight.measureFolder(shown) <= tight.width) : folder,
    [tight, folder],
  );

  return { text, ref };
}

function fittedPath(fit: PathFit | null, file: Fitted, isInFolder: boolean) {
  const folder = isInFolder ? '' : folderOf(file.path);
  const name = nameOf(file.path);
  if (!fit) {
    return { folder, name };
  }

  const width = fit.boxWidth(file);
  const { measureFolder, measureName } = fit;
  if (!fit.oneLine) {
    return {
      folder: shortenFolder(folder, (text) => measureFolder(text) <= width),
      name: shortenName(name, (text) => measureName(text) <= width),
    };
  }

  if (!folder) {
    return { folder, name: shortenName(name, (text) => measureName(text) <= width) };
  }

  const wholeName = measureName(name);
  const fitted = shortenFolder(
    folder,
    (text) => measureFolder(text) + FOLDER_GAP + wholeName <= width,
  );
  if (measureFolder(fitted) + FOLDER_GAP + wholeName <= width) {
    return { folder: fitted, name };
  }

  const rest = width - measureFolder('…/') - FOLDER_GAP;

  return { folder: '…/', name: shortenName(name, (text) => measureName(text) <= rest) };
}
