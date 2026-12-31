import type { Static, TSchema } from 'typebox';
import { Value } from 'typebox/value';

import type { HostingReadFailure, HostingRequest, HostingResult } from '../port';
import { ErrorsSchema, type AnswerErrors } from './answers';

const TIMEOUT_MS = 10_000;
const ANSWER_MAX_BYTES = 16 * 1024 * 1024;
/** GitHub's advice for a limit that names no time. */
const DEFAULT_WAIT_MS = 60_000;
/** Its limits are counted by the hour, so a longer wait is a wrong answer. */
const MAX_WAIT_MS = 60 * 60_000;

export interface GitHubAnswer<T> {
  readonly data: T;
  /** Parts GitHub left out of `data`. */
  readonly errors: AnswerErrors;
}

/** The addresses of a host: GitHub.com, GHE.com with its own domain, or an own server. */
export function gitHubApi(host: string): { readonly graphql: string; readonly rest: string } {
  if (host === 'github.com' || host.endsWith('.ghe.com')) {
    return { graphql: `https://api.${host}/graphql`, rest: `https://api.${host}` };
  }

  return { graphql: `https://${host}/api/graphql`, rest: `https://${host}/api/v3` };
}

interface RestContent {
  readonly method: 'GET' | 'PATCH' | 'POST' | 'PUT';
  readonly body?: object;
}

interface Exchange {
  readonly response: Response;
  readonly answer: ReturnType<typeof parse>;
  readonly errors: AnswerErrors;
}

/**
 * One request and its answer. The token goes to the API address of `repository.host` and nowhere
 * else: a redirect is a failure and is not followed. A failure is only a kind, never a text of GitHub
 * or of an exception (an invalid header is quoted in one).
 */
async function exchange(
  token: string,
  url: string,
  { method, body }: RestContent,
  now: () => number,
): Promise<HostingResult<Exchange>> {
  let response: Response;
  let text: string | undefined;
  try {
    response = await fetch(url, {
      method,
      redirect: 'manual',
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        'User-Agent': 'nevo-specflow',
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    text = await boundedText(response);
  } catch (error) {
    return failed({
      kind: error instanceof Error && error.name === 'TimeoutError' ? 'timeout' : 'unreachable',
    });
  }

  const answer = parse(text);
  const errors = Value.Check(ErrorsSchema, answer?.errors) ? answer.errors : [];
  if (isLimited(response, [...errors, { message: textOf(answer?.message) }])) {
    return failed({ kind: 'rate-limited', retryAt: retryAt(response.headers, now()) });
  }

  return { ok: true, value: { response, answer, errors } };
}

/** Sends one query or mutation. */
export async function askGitHub<T extends TSchema>(
  { repository, token }: HostingRequest,
  query: string,
  variables: Readonly<Record<string, string | number | null>>,
  schema: T,
  now: () => number = Date.now,
): Promise<HostingResult<GitHubAnswer<Static<T>>>> {
  const sent = await exchange(
    token,
    gitHubApi(repository.host).graphql,
    { method: 'POST', body: { query, variables } },
    now,
  );
  if (!sent.ok) {
    return sent;
  }

  const { response, answer, errors } = sent.value;
  if (response.status !== 200) {
    return failed({ kind: kindOfStatus(response.status) });
  }

  const data: unknown = answer?.data;
  if (Value.Check(schema, data)) {
    return { ok: true, value: { data, errors } };
  }

  return failed({ kind: kindOf(errors) });
}

/**
 * What an answer without the pull request means: the repository has none with the number, or GitHub
 * says that it could not give it.
 */
export function withoutPullRequest(errors: AnswerErrors): HostingResult<undefined> {
  const others = errors.filter(
    ({ type, path }) => type !== 'NOT_FOUND' && (path?.includes('pullRequest') ?? true),
  );

  return others.length === 0 ? { ok: true, value: undefined } : failed({ kind: kindOf(others) });
}

/**
 * What an answer without the repository means: there is none, or GitHub could not give a part of it.
 * An error in a list of pull requests, which is never `null`, takes the whole repository away.
 */
export function withoutRepository(errors: AnswerErrors) {
  const others = errors.filter(({ type }) => type !== 'NOT_FOUND');

  return failed({ kind: others.length === 0 ? 'not-found' : kindOf(others) });
}

const kindOf = (errors: AnswerErrors) =>
  errors.some(({ type }) => type === 'FORBIDDEN') ? 'forbidden' : 'other';

/** What GitHub answered over REST: its status and the parsed body. */
export interface GitHubReply {
  readonly status: number;
  readonly body: unknown;
}

/**
 * Sends one REST request to `path` below the repository, once. `no-answer`: a write may have happened.
 * A failure is certain: GitHub refused the login, said to wait, or has the repository elsewhere.
 */
export async function sendToGitHub(
  { repository, token }: HostingRequest,
  path: string,
  content: RestContent,
  now: () => number,
): Promise<HostingResult<GitHubReply | 'no-answer'>> {
  const url = `${gitHubApi(repository.host).rest}/repos/${repository.path}/${path}`;
  const sent = await exchange(token, url, content, now);
  if (!sent.ok) {
    return sent.failure.kind === 'rate-limited' ? sent : { ok: true, value: 'no-answer' };
  }

  const { response, answer } = sent.value;
  const { status } = response;
  if (status === 401) {
    return failed({ kind: 'auth' });
  }

  // With 404 GitHub hides that the login may not write: what it is about could be read.
  if (status === 403 || status === 404) {
    return failed({ kind: 'forbidden' });
  }

  // The old address of a renamed repository. The redirect is not followed: the token is for this one.
  if (status >= 300 && status < 400 && content.method !== 'GET') {
    return failed({ kind: 'moved' });
  }

  return { ok: true, value: status >= 500 ? 'no-answer' : { status, body: answer } };
}

const failed = (failure: HostingReadFailure) => ({ ok: false, failure }) as const;

function kindOfStatus(status: number): HostingReadFailure['kind'] {
  switch (status) {
    case 401:
      return 'auth';
    case 403:
      return 'forbidden';
    case 404:
      return 'not-found';
    default:
      return status >= 500 ? 'unreachable' : 'other';
  }
}

/** GitHub says it with 403, 429 or a 200 that carries an error, and not always in a header. */
function isLimited({ status, headers }: Response, errors: AnswerErrors): boolean {
  if (status === 429 || (status === 403 && headers.has('retry-after'))) {
    return true;
  }

  return (
    (status === 403 && headers.get('x-ratelimit-remaining') === '0') ||
    errors.some(
      ({ type, message }) =>
        type === 'RATE_LIMITED' || type === 'RATE_LIMIT' || /rate limit/iu.test(message ?? ''),
    )
  );
}

function retryAt(headers: Headers, now: number): number {
  const after = Number(headers.get('retry-after') ?? Number.NaN) * 1000;
  const reset =
    headers.get('x-ratelimit-remaining') === '0'
      ? Number(headers.get('x-ratelimit-reset') ?? Number.NaN) * 1000 - now
      : Number.NaN;
  const wait = [after, reset].find((value) => Number.isFinite(value) && value > 0);

  return now + Math.min(wait ?? DEFAULT_WAIT_MS, MAX_WAIT_MS);
}

const textOf = (value: unknown) => (typeof value === 'string' ? value : undefined);

function parse(
  text: string | undefined,
): { data?: unknown; errors?: unknown; message?: unknown } | undefined {
  try {
    const value = JSON.parse(text ?? '') as unknown;

    return typeof value === 'object' && value !== null ? value : undefined;
  } catch {
    return undefined;
  }
}

/** The body, or `undefined` past the limit: a server of a configured host is not trusted to end. */
async function boundedText(response: Response): Promise<string | undefined> {
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  for await (const chunk of response.body ?? []) {
    bytes += (chunk as Uint8Array).length;
    if (bytes > ANSWER_MAX_BYTES) {
      return undefined;
    }

    chunks.push(chunk as Uint8Array);
  }

  return Buffer.concat(chunks).toString('utf8');
}
