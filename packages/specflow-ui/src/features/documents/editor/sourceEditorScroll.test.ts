// @vitest-environment jsdom
import { EditorState } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ScrollAnchor } from './documentScrollAnchor';
import { attachSourceScroll } from './sourceEditorScroll';

let rAFQueue: FrameRequestCallback[] = [];
let measureQueue: { read: () => ScrollAnchor; write: (anchor: ScrollAnchor) => void }[] = [];

const flushFrame = () => {
  const due = rAFQueue;
  rAFQueue = [];
  for (const callback of due) {
    callback(0);
  }
};

const flushMeasure = () => {
  const due = measureQueue;
  measureQueue = [];
  for (const task of due) {
    task.write(task.read());
  }
};

function createStubEditor(linesByMeasure: readonly number[]) {
  const text = Array.from({ length: 40 }, (_, index) => `Line ${index + 1}`).join('\n');
  const state = EditorState.create({ doc: text });
  const dom = document.createElement('div');
  const scrollDOM = document.createElement('div');
  const contentDOM = document.createElement('div');
  dom.appendChild(scrollDOM);
  scrollDOM.appendChild(contentDOM);
  Object.defineProperty(scrollDOM, 'scrollHeight', { value: 2000, configurable: true });
  Object.defineProperty(scrollDOM, 'clientHeight', { value: 400, configurable: true });

  let measureIndex = 0;
  const editor = {
    dom,
    scrollDOM,
    contentDOM,
    state,
    documentPadding: { top: 0, bottom: 0 },
    hasFocus: false,
    lineBlockAtHeight: () => {
      const lineNumber = linesByMeasure[Math.min(measureIndex, linesByMeasure.length - 1)]!;

      return {
        from: state.doc.line(lineNumber).from,
        top: 500,
        height: 20,
      };
    },
    lineBlockAt: (pos: number) => ({
      from: pos,
      top: 500,
      height: 20,
    }),
    scrollSnapshot: () => ({ value: null }) as unknown as ReturnType<EditorView['scrollSnapshot']>,
    requestMeasure: (spec?: {
      read?: () => ScrollAnchor;
      write?: (anchor: ScrollAnchor) => void;
    }) => {
      if (spec?.read && spec.write) {
        measureQueue.push({ read: spec.read, write: spec.write });
      }
    },
    dispatch: vi.fn(),
  } as unknown as EditorView;

  return {
    editor,
    advanceMeasure: () => {
      measureIndex += 1;
      flushMeasure();
    },
  };
}

beforeEach(() => {
  rAFQueue = [];
  measureQueue = [];
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    rAFQueue.push(callback);

    return rAFQueue.length;
  });
  vi.stubGlobal('cancelAnimationFrame', () => {
    rAFQueue = [];
  });
});

afterEach(() => vi.unstubAllGlobals());

describe('attachSourceScroll', () => {
  it('updates the saved anchor when deferred line-wrap measurement shifts the top line', () => {
    // Frame 0 (scroll event) & frame 1 (trailing rAF) see line 20; subsequent CodeMirror
    // measure passes settle at line 22 without another scroll event.
    const { editor, advanceMeasure } = createStubEditor([20, 21, 22, 22, 22]);
    const anchors: ScrollAnchor[] = [];

    const detach = attachSourceScroll(editor, undefined, undefined, () => ({
      onAnchorChange: (anchor) => anchors.push(anchor),
    }));

    editor.scrollDOM.scrollTop = 500;
    editor.scrollDOM.dispatchEvent(new Event('scroll'));
    flushFrame();

    expect(anchors.at(-1)?.line).toBe(20);

    for (let pass = 0; pass < 4; pass++) {
      advanceMeasure();
    }

    expect(anchors.at(-1)?.line).toBe(22);
    detach();
  });

  it('does not overwrite the anchor during a viewport resize quiet window even after a pre-resize wheel', () => {
    const { editor, advanceMeasure } = createStubEditor([20, 12, 12]);
    const anchors: ScrollAnchor[] = [];

    const detach = attachSourceScroll(editor, undefined, undefined, () => ({
      onAnchorChange: (anchor) => anchors.push(anchor),
    }));

    editor.scrollDOM.dispatchEvent(new Event('wheel'));
    editor.scrollDOM.scrollTop = 500;
    editor.scrollDOM.dispatchEvent(new Event('scroll'));
    expect(anchors.at(-1)?.line).toBe(20);

    window.dispatchEvent(new Event('resize'));
    advanceMeasure();

    expect(anchors.at(-1)?.line).toBe(20);
    detach();
  });
});
