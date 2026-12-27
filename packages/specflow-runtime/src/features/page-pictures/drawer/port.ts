import type { PagePicturesTaken, PictureRequest } from '../port';

export interface Drawing {
  /** Rejects with a `PictureRefusal`, or with the error of a program that ended without an answer. */
  readonly answer: Promise<PagePicturesTaken>;
  /** When the browser was there, by `performance.now()`. Until then nothing can be the fault of the page. */
  browserSince(): number | undefined;
  /** Ends the program and its browser by force, whatever the page does; resolves when they are gone. */
  end(): Promise<void>;
}

/** Draws each page in a program of its own, so that nothing a page does reaches the Runtime. */
export interface PageDrawer {
  /** `signal` ends the program at once. One that did not start leaves nothing behind. */
  start(request: PictureRequest, signal: AbortSignal): Promise<Drawing>;
  /** Removes the files of an earlier Runtime. */
  sweep(): Promise<void>;
}
