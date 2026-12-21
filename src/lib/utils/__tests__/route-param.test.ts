import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { Dex } from '@pkmn/dex';
import { describe, expect, it } from 'vitest';
import { decodeRouteParam } from '@/lib/utils/route-param';

const APP_DIR = path.resolve(__dirname, '../../../app');

function dexNames(): string[] {
  return [
    ...Dex.species.all(),
    ...Dex.moves.all(),
    ...Dex.items.all(),
    ...Dex.abilities.all(),
    ...Dex.types.all(),
  ].map((entry) => entry.name);
}

/** Every route file under a dynamic segment (`[name]`, `[type]`, …) of the App Router. */
function dynamicRouteFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== '__tests__') out.push(...dynamicRouteFiles(full));
    } else if (/\.(ts|tsx)$/.test(entry.name) && full.includes('[')) out.push(full);
  }
  return out;
}

describe('decodeRouteParam', () => {
  it.each([
    ['Zygarde-10%25', 'Zygarde-10%'],
    ['Zygarde-10%', 'Zygarde-10%'],
    ['Mr.%20Mime', 'Mr. Mime'],
    ['Mr. Mime', 'Mr. Mime'],
    ['Flab%C3%A9b%C3%A9', 'Flabébé'],
    ['Flabébé', 'Flabébé'],
    ['Farfetch%E2%80%99d', 'Farfetch’d'],
    ['%E0%A4%A', '%E0%A4%A'],
    ['100%', '100%'],
  ])('%s → %s', (raw, decoded) => {
    expect(decodeRouteParam(raw)).toBe(decoded);
  });

  it('returns every dex name unchanged in both forms Next hands over (encoded in a page, decoded in metadata and route handlers)', () => {
    const names = dexNames();
    expect(names).toContain('Zygarde-10%');
    const wrong = names.filter(
      (name) => decodeRouteParam(encodeURIComponent(name)) !== name || decodeRouteParam(name) !== name
    );
    expect(wrong).toEqual([]);
  });

  it('no App Router file under a dynamic segment calls decodeURIComponent itself', () => {
    const offenders = dynamicRouteFiles(APP_DIR).filter((file) => readFileSync(file, 'utf8').includes('decodeURIComponent('));
    expect(offenders.map((file) => path.relative(APP_DIR, file))).toEqual([]);
  });

  it('no page or layout under a dynamic segment encodes a segment it took from params', () => {
    const offenders = dynamicRouteFiles(APP_DIR)
      .filter((file) => path.basename(file) !== 'route.ts')
      .filter((file) =>
        // One block per top-level function: a name bound in generateMetadata says nothing about the page body.
        readFileSync(file, 'utf8')
          .split(/^(?=export |async function |function )/m)
          .some((block) =>
            [...block.matchAll(/const \{([^}]*)\} = await params/g)]
              .flatMap((match) => match[1].split(','))
              .map((entry) => entry.split(':').pop()!.trim())
              .filter(Boolean)
              .some((name) => new RegExp(`encodeURIComponent\\(\\s*${name}\\s*\\)`).test(block))
          )
      );
    expect(offenders.map((file) => path.relative(APP_DIR, file))).toEqual([]);
  });
});
