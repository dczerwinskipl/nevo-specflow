/** `![`, a title with its escapes, and the address up to where the text ends now. */
const unfinished = /^!\[(?:\\.|[^\\\]\n])*(?:\\|\](?:\([^)\n]*)?)?$/;

/**
 * An answer still being written without the reference it stops in the middle of: its raw address
 * says nothing, and the artifact stands there once the reference is whole.
 */
export function withoutUnfinishedReference(text: string): string {
  const start = text.lastIndexOf('![');

  return start >= 0 && unfinished.test(text.slice(start)) ? text.slice(0, start) : text;
}
