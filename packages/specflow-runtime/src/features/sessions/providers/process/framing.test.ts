import { collect } from './framing.test-support';
import { describe, expect, it, vi } from 'vitest';
import { readProviderLines } from './framing';
function* chunks(values: Uint8Array[]) {
  yield* values;
}

describe('bounded provider protocol framing', () => {
  it('preserves UTF-8 across chunks, CRLF and the final unterminated frame', async () => {
    const bytes = Buffer.from('💬\r\nsecond\nlast');
    expect(
      await collect(
        readProviderLines(chunks([bytes.subarray(0, 2), bytes.subarray(2, 7), bytes.subarray(7)])),
      ),
    ).toEqual(['💬', 'second', 'last']);
  });
  it('reports output that ends inside a line, also inside a character, before yielding the rest', async () => {
    const read = async (bytes: Buffer) => {
      const cut = vi.fn();
      const lines = await collect(readProviderLines(chunks([bytes]), undefined, cut));

      return { lines, cut: cut.mock.calls.length };
    };

    expect(await read(Buffer.from('{"a":1}\n'))).toEqual({ lines: ['{"a":1}'], cut: 0 });
    expect(await read(Buffer.from('one\n{"a":'))).toEqual({ lines: ['one', '{"a":'], cut: 1 });
    expect(await read(Buffer.from('{"a":"💬').subarray(0, -1))).toEqual({
      lines: ['{"a":"'],
      cut: 1,
    });
  });
  it('rejects a newline-free oversized frame and malformed encoding', async () => {
    await expect(collect(readProviderLines(chunks([Buffer.alloc(17)]), 16))).rejects.toThrow(
      'byte budget',
    );
    await expect(collect(readProviderLines(chunks([Buffer.from([0xff, 10])])))).rejects.toThrow(
      'UTF-8',
    );
  });
  it('pulls the next source chunk only when its consumer advances', async () => {
    let reads = 0;
    function* source() {
      reads++;
      yield Buffer.from('first\n');
      reads++;
      yield Buffer.from('second\n');
    }

    const reader = readProviderLines(source());
    expect((await reader.next()).value).toBe('first');
    expect(reads).toBe(1);
    expect((await reader.next()).value).toBe('second');
    expect(reads).toBe(2);
    await reader.return(undefined);
  });
});
