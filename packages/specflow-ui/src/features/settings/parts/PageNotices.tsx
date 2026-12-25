import { createContext, useContext, type ReactNode } from 'react';

/** What the open place says before its values: an old answer, a restart to come, a faulty file. */
const PageNoticesContext = createContext<ReactNode>(null);
export const PageNoticesProvider = PageNoticesContext.Provider;

/**
 * Every notice of a page, in one place under its title: those of the open place, then the page's
 * own (`children`).
 */
export function PageNotices({ children }: { children?: ReactNode }) {
  const shared = useContext(PageNoticesContext);

  return (
    <div className="grid gap-3 pt-3 empty:hidden">
      {shared}
      {children}
    </div>
  );
}
