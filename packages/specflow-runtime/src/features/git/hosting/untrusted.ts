/* eslint-disable no-control-regex -- control characters are what this module removes */

/** Control characters and the ones that change the reading direction, but not a line break. */
const UNSAFE = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu;
const LINK_MAX = 2000;

/** One line of a text written outside SpecFlow, at most `max` characters. */
export function plainLine(value: string, max: number): string {
  return plainText(value.replace(/\s+/gu, ' '), max);
}

/** Such a text with its line breaks. */
export function plainText(value: string, max: number): string {
  const text = value.toWellFormed().replace(/\r\n?/gu, '\n').replace(UNSAFE, ' ').trim();
  const characters = [...text];

  return characters.length <= max ? text : `${characters.slice(0, max - 1).join('')}…`;
}

/** An `https` link without credentials, or none. */
export function httpsLink(value: string | null | undefined): string | undefined {
  if (value == null || value.length > LINK_MAX || !URL.canParse(value)) {
    return undefined;
  }

  const { protocol, username, password, href } = new URL(value);

  return protocol === 'https:' && username === '' && password === '' ? href : undefined;
}
