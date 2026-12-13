import { describe, expect, it } from 'vitest';
import { scanWikiNoteContent } from '../moderation';

describe('scanWikiNoteContent', () => {
  it('returns no flags for ordinary competitive notes', () => {
    expect(scanWikiNoteContent('Useful on rain teams because it pressures common Water resists.')).toEqual([]);
  });

  it('flags spam-like note content', () => {
    const flags = scanWikiNoteContent('CHECK THIS OUT!!!!!!!!!!!!!! https://a.test https://b.test https://c.test https://d.test');
    expect(flags).toContain('too_many_links');
    expect(flags).toContain('repeated_characters');
  });
});

describe('scanWikiNoteContent html_markup (CodeQL js/polynomial-redos)', () => {
  it('flags a tag start followed by a closing bracket, and nothing else', () => {
    expect(scanWikiNoteContent('Use <b>Protect</b> first')).toContain('html_markup');
    expect(scanWikiNoteContent('see </div here and then > there')).toContain('html_markup');
    expect(scanWikiNoteContent('<a without a closing bracket')).not.toContain('html_markup');
    expect(scanWikiNoteContent('speed 3 < 5 > 2')).not.toContain('html_markup');
    expect(scanWikiNoteContent('> before <a')).not.toContain('html_markup');
  });

  it('stays linear on many unclosed tag starts', () => {
    const content = '<a'.repeat(50_000);
    const started = performance.now();
    expect(scanWikiNoteContent(content)).not.toContain('html_markup');
    expect(performance.now() - started).toBeLessThan(500);
  });
});
