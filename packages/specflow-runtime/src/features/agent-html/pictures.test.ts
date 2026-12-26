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
    const { artifacts, files } = pictureReferences([
      `<img src="artifact:${id}" srcset="artifact:${id}@2 1x, artifact:${other} 2x"><video poster='artifact:${id}'>
      <style>a{background:url(artifact:${id})}</style><script>const all=["artifact:${other}"]</script>`,
      `<img src="page-photos/a%20b.jpg"><i style="background:url(&quot;../c.PNG&quot;)"></i><img src=d.webp>
      <img src="https://a.test/x.jpg"><img src="C:/x.jpg"><p>Not a file.jpeg, artifact:123</p>`,
    ]);
    expect([...artifacts]).toEqual([
      [`artifact:${id}`, 3],
      [`artifact:${id}@2`, 1],
      [`artifact:${other}`, 2],
    ]);
    expect(files).toEqual(['page-photos/a%20b.jpg', '../c.PNG', 'd.webp', 'file.jpeg']);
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

  it('get other addresses in a document', () => {
    expect(
      withReferences(`<img src="artifact:${id}@1">`, new Map([[`artifact:${id}@1`, 'a/b.jpg']])),
    ).toBe('<img src="a/b.jpg">');
  });

  it('are searched in linear time', () => {
    const started = performance.now();
    pictureReferences(['"'.repeat(200_000), '"a'.repeat(100_000), `"${'a.'.repeat(200_000)}`]);
    expect(performance.now() - started).toBeLessThan(1_000);
  });
});
