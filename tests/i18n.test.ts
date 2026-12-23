import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { messages } from '@/i18n/all';
import { critical } from '@/i18n/dictionary';
import { interpolate, UI_LANGUAGES } from '@/i18n/messages';

const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

describe('interface translations', () => {
  const reference = Object.keys(messages.en).sort();
  it.each(UI_LANGUAGES.map((l) => l.id))(
    '%s defines every key with the same placeholders',
    (lang) => {
      expect(Object.keys(messages[lang]).sort()).toEqual(reference);
      for (const key of reference) {
        expect(messages[lang][key].trim(), `${lang}:${key}`).not.toBe('');
        expect(placeholders(messages[lang][key]), `${lang}:${key}`).toEqual(
          placeholders(messages.en[key]),
        );
      }
    },
  );
  it('keeps the crash screens’ own copy in step with the languages', () => {
    for (const { id } of UI_LANGUAGES)
      for (const [key, text] of Object.entries(critical[id])) expect(text).toBe(messages[id][key]);
  });
  it('ships one language at a time', () => {
    // Only tests may import every language together.
    const importers = (readdirSync(path.resolve('src'), { recursive: true }) as string[])
      .filter((f) => /\.tsx?$/.test(f))
      .filter((f) => /i18n\/all'|\.\/all'/.test(readFileSync(path.resolve('src', f), 'utf8')));
    expect(importers).toEqual([]);
  });
  it('interpolates known variables and keeps unknown ones visible', () => {
    expect(interpolate('{count} new · {x}', { count: 3 })).toBe('3 new · {x}');
  });
  it('defines every literal key used by the interface', () => {
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (/\.tsx?$/.test(full)) files.push(full);
      }
    };
    walk(path.resolve('src'));
    const used = new Set<string>();
    for (const file of files) {
      const source = readFileSync(file, 'utf8');
      for (const m of source.matchAll(/\bt\(\s*['"]([^'"]+)['"]/g)) used.add(m[1]);
      for (const m of source.matchAll(/new AppError\(\s*['"]([A-Z_0-9]+)['"]/g))
        used.add(`error.${m[1]}`);
    }
    expect([...used].filter((key) => !(key in messages.en)).sort()).toEqual([]);
  });
});

it('localizes source codes, regional variants and ISO 639 aliases without changing unknown labels', async () => {
  const { languageLabel, languageOf } = await import('@/i18n/source-language');
  expect(languageLabel('en', 'fr')).toBe('anglais');
  expect(languageLabel('eng', 'de')).toBe('Englisch');
  expect(languageLabel('fr', 'es')).toBe('francés');
  expect(languageLabel('deu', 'it')).toBe('tedesco');
  expect(languageLabel('it', 'en')).toBe('Italian');
  expect(languageLabel('pt_BR', 'fr')).toContain('portugais');
  expect(languageOf('en-US')).toBe('en');
  expect(languageLabel('custom-source', 'fr')).toBe('custom-source');
});
