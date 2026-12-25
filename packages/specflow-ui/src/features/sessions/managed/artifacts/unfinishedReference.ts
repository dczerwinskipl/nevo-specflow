const protocol = 'artifact:';
/** `![`, a title with its escapes, and the address up to where the text ends now. */
const unfinished = /^!\[(?:\\.|[^\\\]\n])*(?:\\|\](?:\((?<address>[^)\n]*))?)?$/;

/** Whether the text ends inside a fenced code block, where a reference is an example of one. */
function endsInCode(text: string): boolean {
  let open: string | undefined;
  for (const line of text.split('\n')) {
    // A fence may stand in a list item or a quote.
    const [, fence, rest = ''] =
      /^[\s>]*(?:(?:[-*+]|\d+[.)])\s+)*(`{3,}|~{3,})(.*)$/.exec(line) ?? [];
    if (!fence) {
      continue;
    }

    if (!open) {
      // Backticks after the opening ones make it code inside a line.
      open = fence.startsWith('`') && rest.includes('`') ? undefined : fence;
    } else if (fence.startsWith(open) && !rest.trim()) {
      open = undefined;
    }
  }

  return open !== undefined;
}

/**
 * An answer still being written without the reference it stops in the middle of: its raw address
 * says nothing, and the artifact stands there once the reference is whole.
 */
export function withoutUnfinishedReference(text: string): string {
  const start = text.lastIndexOf('![');
  const match = start < 0 ? null : unfinished.exec(text.slice(start));
  if (!match) {
    return text;
  }

  const address = match.groups?.address ?? '';
  const artifact = address.startsWith(protocol) || protocol.startsWith(address);

  return artifact && !endsInCode(text.slice(0, start)) ? text.slice(0, start) : text;
}
