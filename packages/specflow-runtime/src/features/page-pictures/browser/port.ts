import type { ArtifactFrameTheme } from '@nevo/specflow-contracts/sessions';

import type { HtmlAnswer } from '../../agent-html';
import type { PageReport, PageStep } from '../port';

export type PictureFormat =
  { readonly type: 'png' } | { readonly type: 'jpeg'; readonly quality: number };

/** One document in one browser of its own. Every call may hang with the page: the caller has the limit. */
export interface BrowserPage {
  load(): Promise<void>;
  /** `undefined` when it was done; otherwise why not, and what the page offers instead. */
  step(step: PageStep): Promise<{ reason: string; found: readonly string[] } | undefined>;
  inspect(): Promise<PageReport>;
  /** Gives the window of the page this height. */
  resize(height: number): Promise<void>;
  scrollTo(top: number): Promise<void>;
  /** A strip of the window over its whole width. */
  picture(strip: { top: number; height: number }, format: PictureFormat): Promise<Buffer>;
  /** Closes the browser and removes its files, whatever the page does. */
  close(): Promise<void>;
}

export interface PageBrowser {
  /** Starts a browser; one that did not start leaves nothing behind. */
  open(page: {
    readonly document: HtmlAnswer;
    readonly width: number;
    readonly height: number;
    readonly theme: ArtifactFrameTheme;
  }): Promise<BrowserPage>;
  /** Removes the files of browsers of an earlier Runtime. */
  sweep(): Promise<void>;
}
