import type { ReactNode } from 'react';
/**
 * The Task page's content: the Task screen arranges its own Main and Secondary (one reading column
 * when narrow). The way back is the page's header Back (Narrow) or its trail.
 */
export function FullTaskView({ children }: { readonly children: ReactNode }) {
  return <div className="grid min-w-0 gap-4">{children}</div>;
}
