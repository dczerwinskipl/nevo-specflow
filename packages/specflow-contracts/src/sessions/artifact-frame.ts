/**
 * What the application and the frame of an HTML artifact agree on. The content of the frame is
 * untrusted: a message is a claim to check, and none starts an operation.
 */

/** The rights of the frame, in its `sandbox` attribute and in the policy of the content. */
export const ARTIFACT_FRAME_SANDBOX = 'allow-scripts allow-forms';

export const ArtifactFrameLimits = {
  /** The highest and widest frame, in CSS pixels: a page taller than its own window grows forever. */
  size: 8_000,
  errorDetail: 300,
  /** Characters: with its link, an answer fits into a message to an agent attempt. */
  answer: 3_600,
} as const;

export type ArtifactFrameTheme = 'light' | 'dark';
/** `inline` follows the height of the content; `window` fills its place and scrolls inside. */
export type ArtifactFrameView = 'inline' | 'window';

/** The `name` of the frame: what the content knows before its first script and paint. */
export function artifactFrameName(start: {
  view: ArtifactFrameView;
  /** The theme of the system without it. */
  theme?: ArtifactFrameTheme;
}): string {
  return JSON.stringify(start);
}

/** To the frame, when the theme changes. */
export interface ArtifactFrameThemeMessage {
  readonly type: 'theme';
  readonly theme: ArtifactFrameTheme;
}

export type ArtifactFrameMessage =
  | { readonly type: 'size'; readonly height: number; readonly width: number }
  /** `blocked`: the policy stopped a script, for example one loaded by address. */
  | { readonly type: 'error'; readonly reason: 'script' | 'blocked'; readonly detail: string }
  /** Escape the content did not use. */
  | { readonly type: 'escape' }
  /** What the person chose in the content, as their own words; `''` when nothing is chosen. */
  | { readonly type: 'answer'; readonly text: string };

/**
 * The message in the data of an event, within the limits, or `undefined` for anything else. The
 * caller first checks that `event.source` is the window of its frame and `event.origin` is `'null'`.
 */
export function parseArtifactFrameMessage(data: unknown): ArtifactFrameMessage | undefined {
  if (typeof data !== 'object' || data === null) {
    return undefined;
  }

  const { type, height, width, reason, detail, text } = data as Record<string, unknown>;
  if (type === 'escape') {
    return { type };
  }

  if (type === 'size' && isSize(height, 1) && isSize(width, 0)) {
    return {
      type,
      height: Math.min(height, ArtifactFrameLimits.size),
      width: Math.min(width, ArtifactFrameLimits.size),
    };
  }

  if (
    type === 'error' &&
    (reason === 'script' || reason === 'blocked') &&
    typeof detail === 'string'
  ) {
    return { type, reason, detail: detail.slice(0, ArtifactFrameLimits.errorDetail) };
  }

  if (type === 'answer' && typeof text === 'string') {
    // Too long is no answer: an earlier one must not stay beside a newer choice.
    return { type, text: text.length > ArtifactFrameLimits.answer ? '' : visibleText(text) };
  }

  return undefined;
}

/** Characters that count as signs and draw nothing, or an empty box. */
const BLANK = /[\u2800\ufff9-\ufffc\u{1d159}]|\u{16fe4}|[^\S\n\t]/gu;

/** Nothing in it is hidden from the person who reads it before sending it. */
function visibleText(text: string): string {
  return (
    text
      .replace(/\r\n?|[\u2028\u2029]/g, '\n')
      .replace(/[^\P{Cc}\n\t]|\p{Default_Ignorable_Code_Point}/gu, '')
      // Also a space that does not hang at the end of a line, and so could fill empty lines.
      .replace(BLANK, ' ')
      .replace(/\n\s*\n/g, '\n\n')
      .trim()
  );
}

function isSize(value: unknown, minimum: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= minimum;
}
