import {
  createContext,
  startTransition,
  useContext,
  useLayoutEffect,
  useMemo,
  useState,
} from 'react';
import type { CommitChangedFile } from '@nevo/specflow-contracts/documents';
import { textMeasurer } from '../../../../shared/text-measure/measureText';
import { folderOf, nameOf, shortenFolder, shortenName } from './pathShortening';
import { LARGE_LIST } from './progressiveMount';

/** Space between the folder and the file name on one line, in px. */
const FOLDER_GAP = 6;
/** The header row's gap before the counts, and between their two sides, in px. */
const COUNTS_GAP = 8;
const COUNTS_INNER_GAP = 6;

type Measure = (text: string) => number;

/**
 * What every file header needs to fit its path, measured once for the whole list: all headers
 * share one width, so one header is read (once per width and layout) instead of each header
 * observing its own size and reading its own fonts. A header's path box is the row's width less
 * the row's fixed parts and its own counts, which are measured in the counts' font.
 */
export interface PathFit {
  readonly oneLine: boolean;
  readonly boxWidth: (file: CommitChangedFile) => number;
  readonly measureFolder: Measure;
  readonly measureName: Measure;
}

const PathFitContext = createContext<PathFit | null>(null);

export const PathFitProvider = PathFitContext.Provider;

/**
 * Reads the list's first header after each change of the list's width or layout. Null until a
 * header is laid out (headers then show the whole path, clipped by CSS) and where no canvas exists.
 * In a large list ({@link LARGE_LIST} headers) the headers fit their paths again in a transition:
 * the browser keeps responding while thousands of headers render after a resize.
 */
export function usePathFit(
  list: HTMLElement | null,
  width: number,
  narrow: boolean,
  headers: number,
): PathFit | null {
  const [fit, setFit] = useState<PathFit | null>(null);
  const hasHeaders = headers > 0;
  const large = headers >= LARGE_LIST;

  useLayoutEffect(() => {
    const apply = (next: PathFit | null) =>
      large ? startTransition(() => setFit(next)) : setFit(next);
    const header = list?.querySelector<HTMLElement>('[data-changes-file-header]');
    const box = header?.querySelector<HTMLElement>('[data-changes-path-box]');
    const name = header?.querySelector<HTMLElement>('[data-changes-name]');
    const mono =
      list?.querySelector<HTMLElement>('[data-changes-folder]') ??
      header?.querySelector<HTMLElement>('[data-changes-counts]');
    if (!header || !box || !name || width === 0) {
      apply(null);

      return;
    }

    const measureName = textMeasurer(name);
    const measureMono = mono ? textMeasurer(mono) : null;
    if (!measureName || !measureMono) {
      apply(null);

      return;
    }

    const counts = header.querySelector<HTMLElement>('[data-changes-counts]');
    const rowWidth = header.getBoundingClientRect().width;
    const fixed =
      rowWidth -
      box.getBoundingClientRect().width -
      (counts ? counts.getBoundingClientRect().width + COUNTS_GAP : 0);
    const countsWidth = (file: CommitChangedFile) => {
      const sides = [
        file.additions > 0 ? `+${String(file.additions)}` : '',
        file.deletions > 0 ? `−${String(file.deletions)}` : '',
      ].filter(Boolean);

      return sides.length === 0
        ? 0
        : sides.reduce((sum, side) => sum + measureMono(side), 0) +
            (sides.length - 1) * COUNTS_INNER_GAP +
            COUNTS_GAP;
    };

    apply({
      oneLine: !narrow,
      boxWidth: (file) => rowWidth - fixed - countsWidth(file),
      measureFolder: measureMono,
      measureName,
    });
    // `hasHeaders`: the first header appears with the list.
  }, [list, width, narrow, hasHeaders, large]);

  return fit;
}

/** The folder and the name one header shows in its width (the whole path until measured). */
export function useFittedPath(file: CommitChangedFile): { folder: string; name: string } {
  const fit = useContext(PathFitContext);

  return useMemo(() => fittedPath(fit, file), [fit, file]);
}

function fittedPath(fit: PathFit | null, file: CommitChangedFile) {
  const folder = folderOf(file.path);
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

  const wholeName = measureName(name);
  const fitted = shortenFolder(
    folder,
    (text) => measureFolder(text) + FOLDER_GAP + wholeName <= width,
  );
  if (!folder || measureFolder(fitted) + FOLDER_GAP + wholeName <= width) {
    return { folder: fitted, name };
  }

  const rest = width - measureFolder('…/') - FOLDER_GAP;

  return { folder: '…/', name: shortenName(name, (text) => measureName(text) <= rest) };
}
