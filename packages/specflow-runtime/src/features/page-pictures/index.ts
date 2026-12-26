import { createInstalledBrowser } from './browser/page';
import { createPagePictures } from './page-pictures';
import type { PagePictures } from './port';

export {
  PictureRefusal,
  type PagePictures,
  type PagePicturesTaken,
  type Picture,
  type PictureRequest,
} from './port';

/** The pictures of pages of this Runtime, by a browser that is installed on the workstation. */
export const createWorkstationPagePictures = (options: {
  readonly executable?: string;
  readonly owner: string;
}): PagePictures => createPagePictures({ browser: createInstalledBrowser(options) });
