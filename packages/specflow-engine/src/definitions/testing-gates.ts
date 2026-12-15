import { isMap, isScalar, isSeq, parseDocument, stringify, type Pair, type YAMLMap } from 'yaml';

/**
 * Gate edits of a workflow definition's YAML for tests (a seed with or without some of its gates),
 * found by gate id and step id through the parsed document, never by the text's layout. The edits
 * cut and insert whole lines, so the rest of the file stays byte for byte as it was. Each edit fails
 * when it would change nothing, so a test never runs against a definition it did not mean to.
 */

type GateList = 'entryGates' | 'exitGates';
const GATE_LISTS: readonly GateList[] = ['entryGates', 'exitGates'];

interface Edit {
  readonly from: number;
  readonly to: number;
  readonly text: string;
}

const lineStart = (text: string, offset: number) => text.lastIndexOf('\n', offset - 1) + 1;
const nextLine = (text: string, offset: number) => {
  const end = text.indexOf('\n', offset);

  return end === -1 ? text.length : end + 1;
};

function stepsOf(text: string): YAMLMap[] {
  const steps = parseDocument(text).get('steps');
  if (!isSeq(steps)) {
    throw new Error('The workflow definition has no steps list.');
  }

  return steps.items.filter(isMap);
}

function pairOf(map: YAMLMap, key: string): Pair | undefined {
  return map.items.find((pair) => isScalar(pair.key) && pair.key.value === key);
}

function applyEdits(text: string, edits: readonly Edit[]): string {
  return [...edits]
    .sort((left, right) => right.from - left.from)
    .reduce((result, edit) => result.slice(0, edit.from) + edit.text + result.slice(edit.to), text);
}

/** The definition without the gates `ids` (any step, entry or exit); an emptied list is dropped. */
export function withoutWorkflowGates(text: string, ids: readonly string[]): string {
  const edits: Edit[] = [];
  const removed = new Set<string>();
  for (const step of stepsOf(text)) {
    for (const list of GATE_LISTS) {
      const pair = pairOf(step, list);
      const gates = pair?.value;
      if (!pair || !isSeq(gates)) {
        continue;
      }

      const dropped = gates.items.filter((gate) => {
        const id = isMap(gate) ? gate.get('id') : undefined;

        return typeof id === 'string' && ids.includes(id);
      });
      for (const gate of dropped) {
        removed.add((gate as YAMLMap).get('id') as string);
      }

      if (dropped.length === 0) {
        continue;
      }

      if (dropped.length === gates.items.length) {
        // The whole list goes, with its key.
        const keyStart = (pair.key as { range?: [number, number, number] }).range![0];
        edits.push({
          from: lineStart(text, keyStart),
          to: nextLine(text, gates.range![1] - 1),
          text: '',
        });
        continue;
      }

      for (const gate of dropped) {
        const range = (gate as YAMLMap).range!;
        edits.push({ from: lineStart(text, range[0]), to: nextLine(text, range[1] - 1), text: '' });
      }
    }
  }

  const missing = ids.filter((id) => !removed.has(id));
  if (missing.length > 0) {
    throw new Error(`The workflow definition declares no gate ${missing.join(', ')}.`);
  }

  return applyEdits(text, edits);
}

/** The gate `id` as the definition declares it (a plain object), to add it back elsewhere. */
export function workflowGate(text: string, id: string): Record<string, unknown> {
  for (const step of stepsOf(text)) {
    for (const list of GATE_LISTS) {
      const gates = step.get(list);
      const gate = isSeq(gates)
        ? gates.items.find((item) => isMap(item) && item.get('id') === id)
        : undefined;
      if (isMap(gate)) {
        return gate.toJSON() as Record<string, unknown>;
      }
    }
  }

  throw new Error(`The workflow definition declares no gate ${id}.`);
}

const indented = (block: string, indent: number) =>
  block
    .split('\n')
    .filter((line) => line.length > 0)
    .map((line) => `${' '.repeat(indent)}${line}\n`)
    .join('');

/** The definition with `gate` first in `step`'s exit (or entry) gates; the step must exist. */
export function withWorkflowGate(
  text: string,
  stepId: string,
  gate: Record<string, unknown>,
  list: GateList = 'exitGates',
): string {
  const step = stepsOf(text).find((candidate) => candidate.get('id') === stepId);
  const idPair = step ? pairOf(step, 'id') : undefined;
  if (!step || !idPair) {
    throw new Error(`The workflow definition has no step ${stepId}.`);
  }

  const item = stringify([gate], { lineWidth: 0 });
  const gates = step.get(list);
  if (isSeq(gates) && gates.items.length > 0) {
    const first = lineStart(text, (gates.items[0] as YAMLMap).range![0]);
    const indent = text.slice(first).search(/\S/u);

    return applyEdits(text, [{ from: first, to: first, text: indented(item, indent) }]);
  }

  // A new list, after the step's `id` line, at the step's key indentation.
  const idStart = (idPair.key as { range?: [number, number, number] }).range![0];
  const indent = idStart - lineStart(text, idStart);
  const at = nextLine(text, idStart);

  return applyEdits(text, [
    { from: at, to: at, text: `${' '.repeat(indent)}${list}:\n${indented(item, indent + 2)}` },
  ]);
}
