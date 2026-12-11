// examples/: the communication reference artwork (brand.json applications), rendered to PNG.
// The same artwork functions feed the book, which embeds them as live HTML instead of PNG.
import { architectureArtworks } from '../artwork/architecture.mjs';
import { announcementArtworks } from '../artwork/announcement.mjs';
import { decisionSheetArtworks } from '../artwork/decision-sheets.mjs';
import { illustrationArtworks } from '../artwork/illustrations.mjs';
import { logoSheetArtworks } from '../artwork/logo-sheets.mjs';
import { presentationArtworks } from '../artwork/presentation.mjs';
import { processArtworks } from '../artwork/process.mjs';
import { productGraphicArtworks } from '../artwork/product-graphic.mjs';
import { artworkDocument, createImages } from '../lib/html.mjs';

/** Every example artwork: { file, title, width, height, html }. */
export function exampleArtworks(context, images) {
  return [
    ...presentationArtworks(context, images),
    ...processArtworks(context, images),
    ...architectureArtworks(context, images),
    ...productGraphicArtworks(context, images),
    ...announcementArtworks(context, images),
    ...illustrationArtworks(context, images),
    ...logoSheetArtworks(context, images),
    ...decisionSheetArtworks(context),
  ];
}

export function registerExamples(outputs, context) {
  outputs.own('examples');
  for (const artwork of exampleArtworks(context, createImages('inline'))) {
    const document = artworkDocument(artwork);
    outputs.addBinary(
      artwork.file,
      [document, `${artwork.width}x${artwork.height}`],
      ({ renderer }) => renderer.html(document, { width: artwork.width, height: artwork.height }),
    );
  }
}
