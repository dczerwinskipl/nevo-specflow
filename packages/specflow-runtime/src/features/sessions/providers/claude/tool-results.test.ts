import { describe, expect, it } from 'vitest';
import { readProviderLines } from '../process/framing';
import { collect } from '../process/framing.test-support';
import { claudeToolOutput, shortenClaudeToolResult } from './tool-results';

const MiB = 1024 * 1024;

/** Claude's output as the process owner reads it: in 64 KiB chunks under the default limit. */
function read(output: string) {
  const bytes = Buffer.from(output);
  function* chunks() {
    for (let at = 0; at < bytes.length; at += 65536) {
      yield bytes.subarray(at, at + 65536);
    }
  }

  return collect(readProviderLines(chunks(), undefined, undefined, shortenClaudeToolResult));
}

/** A tool result line, its fields in the order the real CLI writes them. */
const toolResult = (content: unknown, native: unknown) => ({
  type: 'user',
  message: {
    role: 'user',
    content: [{ tool_use_id: 'toolu_1', type: 'tool_result', content }],
  },
  parent_tool_use_id: null,
  session_id: 's',
  uuid: 'u',
  tool_use_result: native,
  tool_result_meta: [{ id: 'toolu_1' }],
});

describe('Claude tool results over the frame limit', () => {
  it('shortens a picture and a PDF of many megabytes and reads the next line', async () => {
    const data = 'QUJD'.repeat(3 * MiB);
    const picture = { type: 'image', source: { type: 'base64', data, media_type: 'image/png' } };
    const text = { type: 'text', text: 'PDF file read: C:\\work\\zażółć.pdf "quoted"' };
    const line = toolResult([text, picture, picture], { file: { base64: data } });
    const lines = await read(JSON.stringify(line) + '\n{"type":"next"}\n');

    expect(lines).toHaveLength(2);
    expect(lines[1]).toBe('{"type":"next"}');
    expect(lines[0]!.length).toBeLessThan(MiB);
    const frame = JSON.parse(lines[0]!) as typeof line;
    expect(frame).toMatchObject({ type: 'user', session_id: 's', uuid: 'u' });
    expect(frame).not.toHaveProperty('tool_use_result');
    expect(frame.message.content[0]!.content).toMatchObject([
      text,
      { type: 'image', source: { media_type: 'image/png' } },
      { type: 'image', source: { media_type: 'image/png' } },
    ]);
  });
  it('skips the earlier content of a large file that Claude edited', async () => {
    const line = toolResult('The file has been updated.', {
      originalFile: 'alpha "beta"\n'.repeat(MiB / 4),
    });
    const [shortened] = await read(JSON.stringify(line) + '\n');
    expect(JSON.parse(shortened!)).toEqual({
      type: 'user',
      message: line.message,
      parent_tool_use_id: null,
      session_id: 's',
      uuid: 'u',
    });
  });
  it('leaves a line under the limit as it is', async () => {
    const line = JSON.stringify(toolResult('A'.repeat(5000), { base64: 'A'.repeat(5000) }));
    expect(await read(line + '\n')).toEqual([line]);
  });
  it.each([
    ['text of a tool result', toolResult('some words '.repeat(MiB / 8), {})],
    [
      'a control request, whose input SpecFlow answers with',
      { type: 'control_request', request: { input: { content: 'A'.repeat(2 * MiB) } } },
    ],
  ])('still refuses %s over the limit', async (_name, frame) => {
    await expect(read(JSON.stringify(frame) + '\n')).rejects.toThrow('byte budget');
  });
  it.each([
    ['a base64 run', '{"type":"user","message":"'],
    ['a skipped field', '{"type":"user","message":"x","tool_use_result":"'],
  ])('refuses %s that never ends', async (_name, start) => {
    const chunk = Buffer.alloc(MiB, 'A');
    let sent = 0;
    function* endless() {
      yield Buffer.from(start);
      for (;;) {
        sent++;
        yield chunk;
      }
    }

    await expect(
      collect(readProviderLines(endless(), undefined, undefined, shortenClaudeToolResult)),
    ).rejects.toThrow('byte budget');
    expect(sent).toBe(64);
  });
  it('names a file in a kept tool result without its content, whatever its size', () => {
    expect(claudeToolOutput('text')).toBe('text');
    expect(claudeToolOutput(undefined)).toBe('[]');
    expect(
      claudeToolOutput([
        { type: 'text', text: 'Page 1' },
        { type: 'image', source: { type: 'base64', data: 'QUJD', media_type: 'image/png' } },
      ]),
    ).toBe(
      '[{"type":"text","text":"Page 1"},{"type":"image","source":{"type":"base64","data":"[not kept]","media_type":"image/png"}}]',
    );
  });
});
