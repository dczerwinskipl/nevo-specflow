import { AgentBrokerOperationSchema } from '@nevo/specflow-contracts/runtime';
import type { TSchema } from 'typebox';
import { Value } from 'typebox/value';

/** Most problems one refusal names, and the longest name or value of the request it repeats. */
const PROBLEMS_MAX = 5;
const NAME_MAX = 80;
/** The longest path of a field a refusal repeats. */
const PATH_MAX = 200;

type SchemaNode = Readonly<Record<string, unknown>>;

/** Characters that would change how a text reads: the quote around it, controls, invisible formatting. */
const UNPRINTABLE = /["\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Cs}]/gu;

/**
 * Text that comes from the request, as a message may repeat it: bounded, with every unprintable
 * character written as its code. All else in a message comes from the protocol's schema.
 */
export function fromRequest(text: string, max = NAME_MAX): string {
  const cut = text.length > max ? `${text.slice(0, max)}…` : text;

  return cut.replace(UNPRINTABLE, (character) => `\\u{${character.codePointAt(0)!.toString(16)}}`);
}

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

const isRecord = (value: unknown): value is SchemaNode =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const propertiesOf = (node: SchemaNode): SchemaNode =>
  isRecord(node.properties) ? node.properties : {};

/** The fixed values `node` allows (a literal, or a union of literals); `undefined` for any other. */
function fixedValuesOf(node: unknown): readonly unknown[] | undefined {
  if (!isRecord(node)) {
    return undefined;
  }

  if ('const' in node) {
    return [node.const];
  }

  const values = Array.isArray(node.anyOf) ? node.anyOf.map(fixedValuesOf) : [];

  return values.length > 0 && values.every((value) => value !== undefined)
    ? values.flat()
    : undefined;
}

/**
 * `schema` with every union of objects (at any depth, per list entry) replaced by the member `value`
 * names by its discriminator: the field every member fixes to values of its own. Without a member of
 * that value only the discriminator itself is left to judge. The other members would be blamed for
 * fields that are right otherwise, and their errors would crowd out the real one.
 */
function narrowed(schema: unknown, value: unknown): unknown {
  if (!isRecord(schema)) {
    return schema;
  }

  if (Array.isArray(schema.anyOf)) {
    const members = schema.anyOf.filter(
      (member): member is SchemaNode =>
        isRecord(member) && member.type === (Array.isArray(value) ? 'array' : 'object'),
    );
    if (value === null || typeof value !== 'object' || members.length === 0) {
      return schema;
    }

    if (members.length === 1) {
      return narrowed(members[0], value);
    }

    const discriminator = Object.keys(propertiesOf(members[0]!)).find((field) => {
      const values = members.map((member) => fixedValuesOf(propertiesOf(member)[field]));

      return (
        values.every((own) => own !== undefined) &&
        new Set(values.flat()).size === values.flat().length
      );
    });
    if (discriminator === undefined) {
      return schema;
    }

    const named = (value as SchemaNode)[discriminator];
    const member = members.find((candidate) =>
      fixedValuesOf(propertiesOf(candidate)[discriminator])?.includes(named),
    );

    return member !== undefined
      ? narrowed(member, value)
      : {
          type: 'object',
          required: [discriminator],
          properties: {
            [discriminator]: {
              anyOf: members.map((candidate) => propertiesOf(candidate)[discriminator]),
            },
          },
        };
  }

  if (Array.isArray(value) && isRecord(schema.items)) {
    const { items } = schema;

    return value.length > 0
      ? { ...schema, items: value.map((entry) => narrowed(items, entry)) }
      : schema;
  }

  return isRecord(value) && isRecord(schema.properties)
    ? {
        ...schema,
        properties: Object.fromEntries(
          Object.entries(schema.properties).map(([field, node]) => [
            field,
            Object.hasOwn(value, field) ? narrowed(node, value[field]) : node,
          ]),
        ),
      }
    : schema;
}

/** The schema of the operation `name` alone; `undefined` for a name the protocol does not know. */
function operationSchema(name: string): TSchema | undefined {
  return AgentBrokerOperationSchema.anyOf.find((member) => member.properties.name.const === name);
}

/** A missing field, with its allowed values when they are fixed. */
function missing(field: string, node: SchemaNode | undefined): string {
  const values = fixedValuesOf(propertiesOf(node ?? {})[field]);

  return `"${field}"${values ? ` (one of ${values.map((value) => JSON.stringify(value)).join(', ')})` : ''}`;
}

/**
 * What is wrong with `value` against `schema`, each problem once with the path of the field (`/` is
 * the value itself), what is expected there, and for a fixed set of values or fields the allowed
 * ones; inside a union, against the member the value names ({@link narrowed}). Values of the request are
 * never repeated, only the names of its fields ({@link fromRequest}).
 */
export function schemaProblems(declared: TSchema, value: unknown): string[] {
  const schema = narrowed(declared, value) as TSchema;
  const allowed = new Map<string, string[]>();
  const problems = new Map<string, string>();
  for (const error of Value.Errors(schema, value)) {
    // A path may hold keys of the request: the fields of a value the schema leaves open.
    const path = fromRequest(error.instancePath || '/', PATH_MAX);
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
        const unknown = error.params.additionalProperties
          .slice(0, PROBLEMS_MAX)
          .map((field) => `"${fromRequest(field)}"`);
        problems.set(
          `${path} additional`,
          `${path}: unknown field ${unknown.join(', ')}; allowed: ${known.join(', ')}`,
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
          `${path}: missing ${error.params.requiredProperties.map((field) => missing(field, nodeAt(schema, error.schemaPath))).join(', ')}`,
        );
        break;
      case 'propertyNames':
        problems.set(`${path} propertyNames`, `${path}: a field name is not allowed`);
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

  return schema
    ? invalidRequestMessage(
        `The ${operation.name} request is not valid`,
        schemaProblems(schema, operation),
      )
    : `The operation "${fromRequest(operation.name)}" is not known.`;
}
