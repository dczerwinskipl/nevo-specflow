import type { PageReport, PageStep } from '../port';

export type PictureFormat =
  { readonly type: 'png' } | { readonly type: 'jpeg'; readonly quality: number };

/** One document in one browser of its own. Every call may hang with the page: the Runtime has the limit. */
export interface BrowserPage {
  load(): Promise<void>;
  /** `undefined` when it was done; otherwise why not, and what the page offers instead. */
  step(step: PageStep): Promise<{ reason: string; found: readonly string[] } | undefined>;
  inspect(): Promise<PageReport>;
  /** Gives the window of the page this height; `true` when everything stayed in its place. */
  resize(height: number): Promise<boolean>;
  scrollTo(top: number): Promise<void>;
  /** A strip of the window over its whole width. */
  picture(strip: { top: number; height: number }, format: PictureFormat): Promise<Buffer>;
}
