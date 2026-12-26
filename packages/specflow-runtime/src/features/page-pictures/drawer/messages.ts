import { Type } from 'typebox';
import { Value } from 'typebox/value';

import { PictureLimits } from '../encoding';
import type { PagePicturesTaken, Picture, PictureRequest } from '../port';

/** The one line the program reads. */
export interface DrawerOrder {
  readonly request: PictureRequest;
  readonly executable: string;
  /** The empty directory of this browser; the Runtime removes it. */
  readonly profile: string;
  /** Where `playwright-core` is: beside the bundle in the product. */
  readonly driver: string;
  /** The memory the program may take, in MiB: a page that needs more sends far too much. */
  readonly memory: number;
  /** The memory the browser may take with all its processes, in MiB. */
  readonly browserMemory: number;
  readonly extraArguments?: readonly string[];
}

export type DrawerMessage =
  /** The process of the browser, as soon as it runs. */
  | { readonly browser: number }
  | { readonly refusal: string }
  | {
      readonly taken: Omit<PagePicturesTaken, 'pictures'> & {
        /** The data in base64. */
        readonly pictures: readonly (Pick<Picture, 'mediaType'> & { readonly data: string })[];
      };
    };

const elements = Type.Array(Type.Object({ name: Type.String(), size: Type.Number() }));
const texts = Type.Array(Type.String());

const DrawerMessageSchema = Type.Union([
  Type.Object({ browser: Type.Integer({ minimum: 2 }) }),
  Type.Object({ refusal: Type.String() }),
  Type.Object({
    taken: Type.Object({
      report: Type.Object({
        height: Type.Number(),
        contentWidth: Type.Number(),
        tooWide: elements,
        scrolling: elements,
        brokenImages: texts,
        left: Type.Boolean(),
        scriptError: Type.Optional(Type.String()),
      }),
      failedStep: Type.Optional(
        Type.Object({ step: Type.Integer(), reason: Type.String(), found: texts }),
      ),
      notes: texts,
      sizedByWindow: Type.Boolean(),
      parts: Type.Integer({ minimum: 1 }),
      pictures: Type.Array(
        Type.Object({
          data: Type.String(),
          mediaType: Type.Union([Type.Literal('image/png'), Type.Literal('image/jpeg')]),
        }),
        { maxItems: PictureLimits.pictures },
      ),
    }),
  }),
]);

/** The most bytes of a line: an answer with all its pictures in base64, and its texts. */
export const LONGEST_MESSAGE = 1024 * 1024;

/** A line of the program, or `undefined` when it is none of its messages. */
export function parseDrawerMessage(line: string): DrawerMessage | undefined {
  try {
    const message: unknown = JSON.parse(line);

    return Value.Check(DrawerMessageSchema, message) ? message : undefined;
  } catch {
    return undefined;
  }
}
