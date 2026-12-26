import type { ShortenLine } from '../process';

/** `--output-format stream-json` starts every line with the type of its frame. */
const USER_FRAME = Buffer.from('{"type":"user",');
/** Claude's own copy of a tool result, the last large field of the frame. In JSON text only a key reads so. */
const NATIVE_RESULT = Buffer.from(',"tool_use_result":');
/** How much of a base64 run stays in a shortened line; nothing reads it. */
const KEPT_RUN_BYTES = 1024;
const BASE64 = new Uint8Array(256);
for (const byte of Buffer.from(
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/=',
)) {
  BASE64[byte] = 1;
}

/**
 * Shortens the line of a tool result over the frame limit to what SpecFlow reads. Claude writes a
 * picture or a PDF it read as base64 twice in that line, in `message` and in `tool_use_result`, and
 * the whole earlier content of a file it edited in `tool_use_result`. That second field is cut off;
 * a long base64 run before it keeps only its start.
 *
 * Only a `user` frame is shortened: SpecFlow answers a control request with the input it carries, so
 * that must never change.
 */
export const shortenClaudeToolResult: ShortenLine = (line) => {
  if (!line.subarray(0, USER_FRAME.length).equals(USER_FRAME)) {
    return undefined;
  }

  const end = line.indexOf(NATIVE_RESULT);

  return end === -1
    ? { line: withoutLongRuns(line), complete: false }
    : {
        line: Buffer.concat([withoutLongRuns(line.subarray(0, end)), Buffer.from('}')]),
        complete: true,
      };
};

/** Leaves JSON valid: a run holds no quote, and an escape sequence it ends stays whole. */
function withoutLongRuns(line: Buffer): Buffer {
  const kept: Buffer[] = [];
  let from = 0;
  let run = 0;
  for (let at = 0; at <= line.length; at++) {
    if (at < line.length && BASE64[line[at]!]) {
      continue;
    }

    if (at - run > KEPT_RUN_BYTES) {
      kept.push(line.subarray(from, run + KEPT_RUN_BYTES));
      from = at;
    }

    run = at + 1;
  }

  kept.push(line.subarray(from));

  return Buffer.concat(kept);
}

/** A tool result as the Session keeps it: a file inside it (a picture, a PDF) is only named. */
export function claudeToolOutput(content: unknown): string {
  return typeof content === 'string'
    ? content
    : JSON.stringify(content ?? [], (_key, value: unknown) =>
        typeof value === 'object' && value !== null && 'data' in value && isBase64(value)
          ? { ...value, data: '[not kept]' }
          : value,
      );
}

const isBase64 = (source: object) => 'type' in source && source.type === 'base64';
