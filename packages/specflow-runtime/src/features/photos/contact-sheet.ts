import { framedHtml } from '../agent-html';
import type { PagePictures } from '../page-pictures';
import type { PhotosFound } from './port';

const WIDTH = 960;
/** Higher than three rows. */
const HEIGHT = 800;

/** The photographs as one picture, each whole and with its number; `undefined` for one that is missing. */
export async function drawContactSheet(
  pages: Pick<PagePictures, 'take'>,
  thumbnails: readonly ({ readonly mediaType: string; readonly data: Buffer } | undefined)[],
  signal: AbortSignal,
): Promise<PhotosFound['sheet']> {
  const cells = thumbnails.map(
    (thumbnail, index) =>
      `<figure><b>${String(index + 1)}</b>${
        thumbnail
          ? `<img alt="" src="data:${thumbnail.mediaType};base64,${thumbnail.data.toString('base64')}">`
          : ''
      }</figure>`,
  );
  const content = `<style>main{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;padding:8px;background:#fff}figure{margin:0}b{display:block;font:600 16px/22px sans-serif;color:#000}img{display:block;width:100%;height:210px;object-fit:contain;background:#eee}</style><main data-page style="min-height:0">${cells.join('')}</main>`;
  const { pictures } = await pages.take(
    {
      document: framedHtml({ content: Buffer.from(content), styles: undefined }),
      width: WIDTH,
      height: HEIGHT,
      theme: 'light',
      area: 'page',
      steps: [],
      part: 1,
    },
    signal,
  );

  return pictures[0];
}
