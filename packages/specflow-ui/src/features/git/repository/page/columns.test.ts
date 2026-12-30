import { expect, it } from 'vitest';
import { columnsFor } from './columns';

it.each([
  [undefined, 384, false],
  [1172, 384, false],
  [1531, 384, false],
  [1532, 460, false],
  [2032, 520, false],
  [2731, 520, false],
  [2732, 520, true],
])(
  'gives a workspace of %s px a page of %s px, a list beside it: %s',
  (width, pageWidth, hasRoomForList) => {
    expect(columnsFor(width)).toEqual({ pageWidth, hasRoomForList });
  },
);
