/** The element holds the focus or a part of the selection: the reader is using it. */
export function holdsReader(element: Element): boolean {
  if (element.contains(document.activeElement)) {
    return true;
  }

  const selection = document.getSelection();
  if (!selection || selection.rangeCount === 0 || selection.isCollapsed) {
    return false;
  }

  for (let index = 0; index < selection.rangeCount; index += 1) {
    if (selection.getRangeAt(index).intersectsNode(element)) {
      return true;
    }
  }

  return false;
}
