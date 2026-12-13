const URL_REGEX = /https?:\/\//gi;
const HTML_TAG_START_REGEX = /<\/?[a-z]/i;
const REPEATED_CHARACTER_REGEX = /(.)\1{12,}/;

/** A tag start (`<a`, `</a`) with a `>` anywhere after it, found in linear time (no backtracking regex). */
function hasHtmlMarkup(content: string): boolean {
  const start = HTML_TAG_START_REGEX.exec(content);
  return start !== null && content.includes('>', start.index + start[0].length);
}

export function scanWikiNoteContent(content: string): string[] {
  const flags: string[] = [];
  const urls = content.match(URL_REGEX) ?? [];

  if (urls.length > 3) flags.push('too_many_links');
  if (hasHtmlMarkup(content)) flags.push('html_markup');
  if (REPEATED_CHARACTER_REGEX.test(content)) flags.push('repeated_characters');

  const letters = [...content].filter((char) => /[a-z]/i.test(char));
  if (letters.length >= 40) {
    const upper = letters.filter((char) => char === char.toUpperCase()).length;
    if (upper / letters.length > 0.8) flags.push('excessive_caps');
  }

  return flags;
}