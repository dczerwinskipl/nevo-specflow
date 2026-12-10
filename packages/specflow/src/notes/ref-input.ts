import type { AgentNoteRef } from '@nevo/specflow-contracts/documents';
import { InvalidArgumentError } from 'commander';

const LINES = /^(.*):(\d+)(?:-(\d+))?$/u;

/**
 * One `--ref <path[:line[-endLine]]>` of `notes add`: a checkout-relative path, optionally a line
 * or a line range (`src/a.ts:3-9`). The Engine checks the path's shape.
 */
export function parseRef(value: string): AgentNoteRef {
  const match = LINES.exec(value);
  if (match === null) {
    return { path: value };
  }

  const [, path, line, endLine] = match;
  if (path === undefined || path.length === 0 || Number(line) < 1) {
    throw new InvalidArgumentError('Give a path, then optionally :line or :line-endLine.');
  }

  return {
    path,
    line: Number(line),
    ...(endLine !== undefined ? { endLine: Number(endLine) } : {}),
  };
}

export function collectRef(value: string, previous: AgentNoteRef[]): AgentNoteRef[] {
  return [...previous, parseRef(value)];
}
