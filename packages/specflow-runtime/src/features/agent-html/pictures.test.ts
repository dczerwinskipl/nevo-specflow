import { describe, expect, it } from 'vitest';
import { ArtifactLimits } from '@nevo/specflow-contracts/sessions';

import { exportedHtml, framedHtml } from './document';
import { pictureArtifact, pictureReferences, withReferences } from './pictures';

const id = '11111111-1111-4111-8111-111111111111';
const other = '22222222-2222-4222-8222-222222222222';
const png = { mediaType: 'image/png', data: Buffer.from('png') };
const data = `data:image/png;base64,${png.data.toString('base64')}`;

describe('the pictures of agent HTML', () => {
  it('are found in attributes, styles and scripts', () => {
    const { artifacts, files } = pictureReferences({
      html: `<img src="artifact:${id}" srcset="artifact:${id}@2 1x, artifact:${other} 2x"><video poster='artifact:${id}'>
      <style>a{background:url(artifact:${id})}</style><script>const all=["artifact:${other}"]</script>
      <img src="page-photos/a%20b.jpg"><i style="background:url(&quot;../c.PNG&quot;)"></i><img src=d.webp>
      <img src="https://a.test/x.jpg"><img src="C:/x.jpg"><p>Not a file.jpeg, artifact:123</p>`,
      css: `b{background:url(artifact:${other}@3)}`,
    });
    expect([...artifacts]).toEqual([
      [`artifact:${id}`, 3],
      [`artifact:${id}@2`, 1],
      [`artifact:${other}`, 2],
      [`artifact:${other}@3`, 1],
    ]);
    expect(files).toEqual(['page-photos/a%20b.jpg', '../c.PNG', 'd.webp']);
    expect(pictureArtifact(`artifact:${id}@2`)).toEqual({ artifactId: id, version: 2 });
    expect(pictureArtifact(`artifact:${id}`)).toEqual({ artifactId: id });
  });

  it('are data of the document in the frame and in the export, and the policy stays closed', () => {
    const html = {
      content: Buffer.from(`<img src="artifact:${id}"><img src="artifact:${other}">`),
      styles: Buffer.from(`a{background:url(artifact:${id})}`),
      pictures: new Map([[`artifact:${id}`, png]]),
    };
    const framed = framedHtml(html);
    expect(framed.body).toContain(`url(${data})`);
    expect(framed.body).toContain(`<img src="${data}"><img src="artifact:${other}">`);
    expect(framed.headers['Content-Security-Policy']).toContain('img-src data:;');
    expect(exportedHtml('Page', html).body).toContain(`<img src=&quot;${data}&quot;>`);
  });

  it('stay within the limit, also when one is shown many times', () => {
    const half = { mediaType: 'image/png', data: Buffer.alloc(ArtifactLimits.pictureBytes / 2) };
    const { body } = framedHtml({
      content: Buffer.from(`<img src="artifact:${id}">`.repeat(5)),
      styles: undefined,
      pictures: new Map([[`artifact:${id}`, half]]),
    });
    expect(body.match(/src="data:/gu)).toHaveLength(2);
    expect(body.match(/src="artifact:/gu)).toHaveLength(3);
  });

  it('are never words of the page', () => {
    const address = `artifact:${id}`;
    const page = (reference: string) =>
      `<!-- ${address} --><title>${address}</title><p>1 < 2 ${address}</p>
      <img ALT="${address}, a > b" title='${address}' src='${reference}' data-title="${reference}">
      <a download=${address} href=${reference}>${address}</a><i style="background:url(${reference})">x</i>
      <SCRIPT>const a = '<p title="${reference}">${reference}</p>'</SCRIPT>${address}
      <style>p{background:url(${reference})}</style><img src="${reference}`;
    expect(withReferences(page(address), new Map([[address, 'a.jpg']]))).toBe(page('a.jpg'));
    expect([...pictureReferences({ html: page(address) }).artifacts]).toEqual([[address, 8]]);
    const words = '<img src="a.jpg" alt="b.jpg"><p>c.jpg</p>';
    expect(pictureReferences({ html: words }).files).toEqual(['a.jpg']);
  });

  it('are found in strings and lists of a script, and beside a query or a fragment', () => {
    const address = `artifact:${id}`;
    const html = String.raw`<script>a=[\`a.jpg\`, "<img src=\"b.jpg\">"]</script>
      <i data-all="c.jpg;d.jpg|${address}"><img src="e.jpg?v=2&amp;w=3"><img src="f.jpg#x"><img src="${address}?v=2">`;
    const { artifacts, files } = pictureReferences({ html });
    expect(files).toEqual(['a.jpg', 'b.jpg', 'c.jpg', 'd.jpg', 'e.jpg', 'f.jpg']);
    expect([...artifacts]).toEqual([[address, 2]]);

    // Data with a query after it is no picture.
    const { body } = framedHtml({
      content: Buffer.from(html),
      styles: undefined,
      pictures: new Map([
        ['e.jpg', png],
        ['f.jpg', png],
      ]),
    });
    expect(body).toContain(`<img src="${data}"><img src="${data}#x">`);
  });

  it('get other addresses in a document', () => {
    expect(
      withReferences(`<img src="artifact:${id}@1">`, new Map([[`artifact:${id}@1`, 'a/b.jpg']])),
    ).toBe('<img src="a/b.jpg">');
  });

  it('are searched in linear time', () => {
    const started = performance.now();
    for (const part of [
      '"',
      '"a',
      'a.',
      '<a',
      '<a ="',
      "<a b='",
      '<a b="\'>',
      '<!--',
      '<script>',
      '<style ',
      '= ',
      '<a b ',
      '\\',
      'a.jpg?',
      'a.jpg?&amp;',
      'a.jpg?&a',
    ]) {
      const html = `"${part.repeat(400_000 / part.length)}`;
      pictureReferences({ html });
      pictureReferences({ html: `<a ${html}` });
    }

    expect(performance.now() - started).toBeLessThan(3_000);
  });
});
