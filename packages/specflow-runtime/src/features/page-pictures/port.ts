import type { ArtifactFrameTheme } from '@nevo/specflow-contracts/sessions';

import type { HtmlAnswer } from '../agent-html';

/** Something to do in the page before the picture, as a person would. */
export type PageStep =
  { readonly click: string } | { readonly fill: string; readonly value: string };

export interface PictureRequest {
  /** The document with its headers, as a frame of the application gets it. */
  readonly document: HtmlAnswer;
  /** The width of the frame, in CSS pixels. */
  readonly width: number;
  readonly theme: ArtifactFrameTheme;
  /** `page`: from the top to the end, in parts; `screen`: what one window shows. */
  readonly area: 'page' | 'screen';
  readonly steps: readonly PageStep[];
  /** The part of a page to begin with, from 1. */
  readonly part: number;
}

export interface Picture {
  readonly data: Buffer;
  readonly mediaType: 'image/png' | 'image/jpeg';
}

/** An element of the page, named so that the author of the page finds it. */
export interface NamedElement {
  readonly name: string;
  /** Its width or its height, whichever the list is about, in CSS pixels. */
  readonly size: number;
}

/** What a look at the picture does not tell. */
export interface PageReport {
  readonly height: number;
  /** The width of the content; more than the width of the frame when the page scrolls sideways. */
  readonly contentWidth: number;
  /** What makes the page wider than its frame, the first few. */
  readonly tooWide: readonly NamedElement[];
  /** Areas that scroll inside the page, the first few, by the height of their whole content. */
  readonly scrolling: readonly NamedElement[];
  /** The images that did not load, the first few. */
  readonly brokenImages: readonly string[];
  /** The page went to another address, which its frame does not allow: an error page is there now. */
  readonly left: boolean;
  /** The first error of a script, or the script the policy of the document stopped. */
  readonly scriptError?: string;
}

export interface FailedStep {
  /** The step, from 1. */
  readonly step: number;
  readonly reason: string;
  /** What the page offers instead: texts to click or labels of fields. */
  readonly found: readonly string[];
}

export interface PagePicturesTaken {
  readonly report: PageReport;
  readonly failedStep?: FailedStep;
  /** The page sizes itself by the window, so each part is one window of it. */
  readonly sizedByWindow: boolean;
  /** How many parts the area has; the pictures are those from `part` on, as many as fit. */
  readonly parts: number;
  readonly pictures: readonly Picture[];
}

/** Why there is no picture, in words for the agent that asked. Nothing else fails because of it. */
export class PictureRefusal extends Error {
  override readonly name = 'PictureRefusal';
}

/** Draws untrusted HTML in a browser of the workstation, without a network, and closes it again. */
export interface PagePictures {
  /** Rejects with a {@link PictureRefusal}; `signal` stops it. */
  take(request: PictureRequest, signal: AbortSignal): Promise<PagePicturesTaken>;
  /** Removes what a Runtime that was killed left behind. Only before the first picture. */
  sweep(): Promise<void>;
  /** Stops what runs and waits until its browsers are closed. */
  close(): Promise<void>;
}
