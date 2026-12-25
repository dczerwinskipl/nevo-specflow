import { createContext, useContext } from 'react';
import { useRouterState } from '@tanstack/react-router';
import { placeAddress, type SettingsPlace } from '../pages/settingsPages';
import { CurrentPlaceContext } from '../pages/settingsPlace';

/** How a file was opened, in the state of its visit; without it an address was opened directly. */
export interface SettingsFileVisit {
  /** The history index of the page's visit the file was opened from, also through other files. */
  readonly originIndex?: number;
  /** The path of the file whose link led here. */
  readonly previous?: string;
}

interface OpenFile {
  readonly path: string;
  /** The page it was opened from. */
  readonly from?: SettingsPlace;
}

/** The file that is open, for the links in it. */
const OpenFileContext = createContext<OpenFile | undefined>(undefined);
export const OpenFileProvider = OpenFileContext.Provider;

/** What a link to a file hands on: the page to return to stays the one the first file was opened from. */
export function useFileOrigin(): {
  readonly search: { from?: string };
  readonly visit: SettingsFileVisit;
} {
  const open = useContext(OpenFileContext);
  const place = useContext(CurrentPlaceContext);
  const { __TSR_index: index, specflowSettingsFile: visit } = useRouterState({
    select: ({ location }) => location.state,
  });
  const from = open ? open.from : place;

  return {
    search: from ? { from: placeAddress(from) } : {},
    visit: open ? { originIndex: visit?.originIndex, previous: open.path } : { originIndex: index },
  };
}
