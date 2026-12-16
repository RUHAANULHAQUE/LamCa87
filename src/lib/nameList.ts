/** A list bullet or number at the start of a line: "- ", "* ", "• ", "– ", "1. " or "1) ". */
const LIST_MARKER = /^(?:[-*•–]|\d{1,3}[.)])(?:\s+|$)/;

/**
 * The names in what was typed or pasted into an Add box: one per line, without blank lines,
 * spaces at either end, or the bullets and numbers of a list copied from notes.
 */
export function parseNameList(text: string): string[] {
  return text
    .split(/\r\n|\r|\n/)
    .map((line) => line.trim().replace(LIST_MARKER, '').trim())
    .filter((name) => name.length > 0);
}
