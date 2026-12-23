import { AgentBrokerOperationSchema } from '@nevo/specflow-contracts/runtime';
import type { TSchema } from 'typebox';
import { Value } from 'typebox/value';

/** Most problems one refusal names, and the longest name or value of the request it repeats. */
const PROBLEMS_MAX = 5;
const NAME_MAX = 80;

type SchemaNode = Readonly<Record<string, unknown>>;

const bounded = (text: string): string =>
  text.length > NAME_MAX ? `${text.slice(0, NAME_MAX)}…` : text;

/** The part of `schema` a validation error's `schemaPath` (`#/properties/...`) points at. */
function nodeAt(schema: TSchema, schemaPath: string): SchemaNode | undefined {
  let node: unknown = schema;
  for (const part of schemaPath.split('/').slice(1)) {
    if (node === null || typeof node !== 'object') {
      return undefined;
    }

    node = (node as SchemaNode)[part.replaceAll('~1', '/').replaceAll('~0', '~')];
  }

  return node !== null && typeof node === 'object' ? (node as SchemaNode) : undefined;
}

/** The schema of the operation `name` alone; `undefined` for a name the protocol does not know. */
function operationSchema(name: string): TSchema | undefined {
  return AgentBrokerOperationSchema.anyOf.find((member) => member.properties.name.const === name);
}

/**
 * What is wrong with `value` against `schema`, each problem once with the path of the field (`/` is
 * the value itself), what is expected there, and for a fixed set of values or fields the allowed
 * ones. Values of the request are never repeated, only the names of its unknown fields.
 */
export function schemaProblems(schema: TSchema, value: unknown): string[] {
  const allowed = new Map<string, string[]>();
  const problems = new Map<string, string>();
  for (const error of Value.Errors(schema, value)) {
    const path = error.instancePath || '/';
    switch (error.keyword) {
      case 'const':
        allowed.set(path, [
          ...(allowed.get(path) ?? []),
          JSON.stringify(error.params.allowedValue),
        ]);
        break;
      case 'additionalProperties': {
        const known = Object.keys(
          (nodeAt(schema, error.schemaPath)?.properties as SchemaNode | undefined) ?? {},
        ).filter((field) => path !== '/' || field !== 'name');
        const unknown = error.params.additionalProperties.map((field) => `"${bounded(field)}"`);
        problems.set(
          `${path} additional`,
          `${path}: unknown field ${unknown.slice(0, PROBLEMS_MAX).join(', ')}; allowed: ${known.join(', ')}`,
        );
        break;
      }

      // Said better by others: an unknown field by `additionalProperties`, a union by its members.
      case 'boolean':
      case 'anyOf':
        break;
      case 'required':
        problems.set(
          `${path} required`,
          `${path}: missing ${error.params.requiredProperties.map((field) => `"${field}"`).join(', ')}`,
        );
        break;
      default:
        problems.set(`${path} ${error.keyword}`, `${path}: ${error.message}`);
    }
  }

  for (const [path, values] of allowed) {
    problems.set(`${path} const`, `${path}: must be one of ${[...new Set(values)].join(', ')}`);
  }

  return [...problems.values()];
}

const listed = (problems: readonly string[]): string => {
  const more = problems.length - PROBLEMS_MAX;

  return `${problems.slice(0, PROBLEMS_MAX).join('; ')}${more > 0 ? `; and ${String(more)} more` : ''}`;
};

/** The text of an invalid request: `prefix`, then its problems. */
export function invalidRequestMessage(prefix: string, problems: readonly string[]): string {
  return problems.length === 0 ? `${prefix}.` : `${prefix}: ${listed(problems)}.`;
}

/**
 * Why the operation of an invalid request is refused, judged against the schema of the operation it
 * names, never against the other operations of the protocol: their fields would be blamed instead.
 */
export function invalidOperationMessage(operation: { readonly name: string }): string {
  const schema = operationSchema(operation.name);

  return invalidRequestMessage(
    `The ${bounded(operation.name)} request is not valid`,
    schema ? schemaProblems(schema, operation) : ['the operation is not known'],
  );
}
