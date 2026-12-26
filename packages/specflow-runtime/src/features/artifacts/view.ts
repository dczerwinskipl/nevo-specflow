import {
  ArtifactLimits,
  type ArtifactType,
  type ArtifactVersion,
  type ViewArtifact,
} from '@nevo/specflow-contracts/sessions';

import { framedHtml, type HtmlAnswer, type HtmlContent } from '../agent-html';
import { PictureRefusal, type PagePictures, type PagePicturesTaken } from '../page-pictures';
import { SessionError, type ArtifactView } from '../sessions';
import { unshownPictures } from './shown-pictures';

interface ViewedVersion {
  readonly artifact: ArtifactVersion;
  readonly content: () => Promise<Buffer>;
  readonly html: () => Promise<HtmlContent>;
  readonly stopped: AbortSignal;
}

/** The application draws these with its own components, so no document of theirs exists. */
const DRAWN_BY_THE_APPLICATION: Partial<Record<ArtifactType, string>> = {
  mermaid:
    'A Mermaid diagram is drawn by the application, so there is no picture of it. Check its text with read_artifact. Only html and image artifacts can be looked at.',
  markdown:
    'A Markdown document is drawn by the application, so there is no picture of it. Check its text with read_artifact. Only html and image artifacts can be looked at.',
};

/** An image as the application shows it: at its own size, never wider than the frame. */
const imageDocument = (artifact: ArtifactVersion, data: Buffer): HtmlAnswer =>
  framedHtml({
    content: Buffer.from(
      `<div data-page style="min-height:0"><img alt="" style="display:block;max-width:100%;height:auto" src="data:${artifact.mediaType};base64,${data.toString('base64')}"></div>`,
    ),
    styles: undefined,
  });

/** A usual window of a computer or, for a narrow frame, of a phone. */
const windowHeight = (width: number) => (width <= 500 ? 844 : 900);

const px = (size: number) => `${String(size)} px`;
const listed = (elements: readonly { name: string; size: number }[]) =>
  elements.map(({ name, size }) => `- ${name}: ${px(size)}`);

/** What the agent can act on, the most important first. */
function reportText(
  asked: ViewArtifact,
  { width, height }: { readonly width: number; readonly height: number },
  taken: PagePicturesTaken,
  missing: readonly string[],
): string {
  const { report, failedStep, parts, pictures, sizedByWindow } = taken;
  const from = asked.part ?? 1;
  const next = from + pictures.length;
  const lines: string[] = [];
  if (failedStep) {
    lines.push(
      `Step ${String(failedStep.step)} failed, and the steps after it were not done. ${failedStep.reason}`,
      ...(failedStep.found.length > 0
        ? [`The page offers: ${failedStep.found.map((text) => `"${text}"`).join(', ')}.`]
        : []),
      'The picture shows the page as it was then.',
    );
  }

  lines.push(...taken.notes);

  if (report.left) {
    lines.push(
      'The page left for another address. The frame has no network, so the user sees an error page instead. Remove that navigation.',
    );
  }

  if (report.scriptError !== undefined) {
    lines.push(`The first error of a script: ${report.scriptError}`);
  }

  if (missing.length > 0) {
    lines.push(
      `These addresses show nothing, for the version has no such picture: ${missing.join(', ')}. Publish the next version with the address of an image artifact.`,
    );
  }

  if (report.brokenImages.length > 0) {
    lines.push(`Images that did not load: ${report.brokenImages.join(', ')}`);
  }

  if (report.contentWidth > width) {
    lines.push(
      `The page is ${px(report.contentWidth)} wide in a frame of ${px(width)}, so it scrolls sideways.${report.tooWide.length > 0 ? ' What reaches past the frame, with its width:' : ''}`,
      ...listed(report.tooWide),
    );
  }

  if (report.scrolling.length > 0) {
    lines.push(
      'These areas scroll inside the page, so the picture shows only a part of them. The height of their content:',
      ...listed(report.scrolling),
    );
  }

  lines.push(
    asked.area === 'screen'
      ? `The picture is one window of the page, which is ${px(report.height)} high.`
      : `The page is ${px(report.height)} high.${
          parts > 1
            ? ` The pictures are parts ${String(from)} to ${String(next - 1)} of ${String(parts)}, from the top.${next <= parts ? ` Ask for the next ones with part ${String(next)}.` : ''}`
            : ''
        }`,
  );
  if (sizedByWindow) {
    lines.push(
      `Its layout follows the height of the window (100vh, or something fixed to an edge), so the pictures show it scrolled in a window ${px(height)} high. Each repeats the end of the one before, and what is fixed is in every picture.`,
    );
  }

  return lines.join('\n');
}

/** Draws one version as the user sees it. A refusal tells the agent what to do instead. */
export async function viewArtifact(
  pages: Pick<PagePictures, 'take'>,
  asked: ViewArtifact,
  { artifact, content, html, stopped }: ViewedVersion,
): Promise<ArtifactView> {
  const drawnElsewhere = DRAWN_BY_THE_APPLICATION[artifact.type];
  if (drawnElsewhere !== undefined) {
    throw new SessionError('SESSION_INPUT_INVALID', drawnElsewhere);
  }

  const { width = ArtifactLimits.viewWidth.default, theme = 'light', part = 1, steps = [] } = asked;
  const { height = windowHeight(width) } = asked;
  if (artifact.type === 'image' && steps.length > 0) {
    throw new SessionError('SESSION_INPUT_INVALID', 'An image takes no steps.');
  }

  const page = artifact.type === 'html' ? await html() : undefined;
  const document = page ? framedHtml(page) : imageDocument(artifact, await content());
  try {
    const taken = await pages.take(
      { document, width, height, theme, part, steps, area: asked.area ?? 'page' },
      stopped,
    );

    return {
      artifact,
      width,
      height: taken.report.height,
      theme,
      parts: { from: part, to: part + taken.pictures.length - 1, of: taken.parts },
      report: reportText(asked, { width, height }, taken, page ? unshownPictures(page) : []),
      pictures: taken.pictures,
    };
  } catch (error) {
    throw error instanceof PictureRefusal
      ? new SessionError('CAPABILITY_UNSUPPORTED', error.message, undefined, { cause: error })
      : error;
  }
}
