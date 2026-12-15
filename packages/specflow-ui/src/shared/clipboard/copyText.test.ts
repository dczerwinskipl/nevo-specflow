import { afterEach, describe, expect, it, vi } from 'vitest';
import { copyText } from './copyText';

describe('copyText', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('writes the text and resolves true', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });

    await expect(copyText('docs/a.md')).resolves.toBe(true);
    expect(writeText).toHaveBeenCalledWith('docs/a.md');
  });

  it('resolves false without a clipboard (an insecure context)', async () => {
    vi.stubGlobal('navigator', {});

    await expect(copyText('x')).resolves.toBe(false);
  });

  it('resolves false when the browser refuses the write', async () => {
    vi.stubGlobal('navigator', {
      clipboard: { writeText: vi.fn().mockRejectedValue(new Error('denied')) },
    });

    await expect(copyText('x')).resolves.toBe(false);
  });

  it('falls back to document.execCommand in insecure contexts without navigator.clipboard', async () => {
    vi.stubGlobal('navigator', {});
    const textarea = {
      value: '',
      style: {} as Record<string, string>,
      setAttribute: vi.fn(),
      focus: vi.fn(),
      select: vi.fn(),
      setSelectionRange: vi.fn(),
      remove: vi.fn(),
    };
    const appendChild = vi.fn();
    const execCommand = vi.fn().mockReturnValue(true);
    vi.stubGlobal('document', {
      activeElement: null,
      body: { appendChild },
      createElement: vi.fn().mockReturnValue(textarea),
      execCommand,
    });

    await expect(copyText('hello over http')).resolves.toBe(true);
    expect(appendChild).toHaveBeenCalledWith(textarea);
    expect(textarea.value).toBe('hello over http');
    expect(textarea.select).toHaveBeenCalled();
    expect(textarea.setSelectionRange).toHaveBeenCalledWith(0, 'hello over http'.length);
    expect(execCommand).toHaveBeenCalledWith('copy');
    expect(textarea.remove).toHaveBeenCalled();
  });
});
