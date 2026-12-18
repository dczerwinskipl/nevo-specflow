// book/: the brand book as one self-contained HTML file (Inter, logos and screenshots inlined) and a
// PDF with one page per sheet. The pages are built from the editorial modules in book/editorial,
// so the HTML is deterministic text and --check compares it byte for byte.
import { bookHtml } from '../book/editorial/book.mjs';

export function registerBook(outputs, context) {
  const { book } = context.brand;
  const [width, height] = book.page;
  const { html } = bookHtml(context);
  outputs.own('book');
  outputs.addText(book.html, html);
  outputs.addBinary(book.pdf, [html, `${width}x${height}`], ({ renderer }) =>
    renderer.pdf(html, { width, height }),
  );
}
