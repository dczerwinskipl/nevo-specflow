import { useState } from 'react';
import { sourceKey, type ChangesSource } from './source';

const pathsKey = ({ paths }: ChangesSource) => paths?.join('\n');

/** The first of equal sources a host passes: a new object naming the same changes keeps the reader. */
export function useSameSource(source: ChangesSource): ChangesSource {
  const [held, setHeld] = useState(source);
  const same =
    held.specId === source.specId &&
    sourceKey(held) === sourceKey(source) &&
    pathsKey(held) === pathsKey(source);
  if (!same) {
    setHeld(source);
  }

  return same ? held : source;
}
