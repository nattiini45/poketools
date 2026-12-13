/**
 * The ids the Smogon data imports put into a request path: a Showdown format id (`gen9ou`, `gen9vgc2025`) for the
 * usage stats, a generation number for the sample sets. Lower-case letters and digits only, so an id can never leave
 * its path segment on pkmn.github.io (no `/`, `.`, `?`, `#`, `%` or `@`).
 */
export const SMOGON_FORMAT_ID_PATTERN = /^gen[1-9][a-z0-9]{1,48}$/;

export function isSmogonFormatId(value: unknown): value is string {
  return typeof value === 'string' && SMOGON_FORMAT_ID_PATTERN.test(value);
}

/** A generation number of the sample-set files (`gen9.json`): a whole number from 1 to 99. */
export function isSmogonGeneration(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 99;
}
