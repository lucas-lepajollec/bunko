import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
const directory = mkdtempSync(path.join(tmpdir(), 'bunko-synopsis-'));
process.env.BUNKO_DATA_DIR = path.join(directory, 'state');
process.env.BUNKO_LIBRARY_DIR = path.join(directory, 'library');
process.env.BUNKO_WORKER = 'false';
const { enterFixtureTenant } = await import('./tenant-fixture');
enterFixtureTenant();
const { chunks, resetSynopsisRest, translatedText } = await import('../src/lib/synopsis');
const { textLanguage } = await import('../src/domain/text-language');

const asked: string[] = [];
let status = 200;
beforeEach(() => {
  asked.length = 0;
  status = 200;
  resetSynopsisRest();
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL) => {
      const url = new URL(String(input));
      expect(url.hostname).toBe('api.mymemory.translated.net');
      asked.push(`${url.searchParams.get('langpair')} ${url.searchParams.get('q')}`);
      return Response.json({
        responseStatus: status,
        responseData: { translatedText: `C&#39;est « ${asked.length} »` },
      });
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());
afterAll(() => rmSync(directory, { recursive: true, force: true }));

const ENGLISH = 'The students go to the beach and the island is not what it seems.';

it('recognises the language of a synopsis', () => {
  expect(textLanguage(ENGLISH)).toBe('en');
  expect(textLanguage('Les élèves partent dans une île qui est déserte.')).toBe('fr');
  expect(textLanguage('Die Schüler sind mit der Lehrerin auf der Insel und das ist gut.')).toBe(
    'de',
  );
  expect(textLanguage('彼らは島へ行く。')).toBe('ja');
  expect(textLanguage('Zzz')).toBeNull();
});

it('cuts long texts between sentences, within what the service accepts', () => {
  const parts = chunks(`${'The island is quiet. '.repeat(60)}`.trim());
  expect(parts.length).toBeGreaterThan(1);
  for (const p of parts) {
    expect(Buffer.byteLength(p)).toBeLessThanOrEqual(480);
    expect(p.endsWith('.')).toBe(true);
  }
  for (const p of chunks('島'.repeat(700))) expect(Buffer.byteLength(p)).toBeLessThanOrEqual(480);
});

it('translates once, keeps the answer, and leaves a text already in the language alone', async () => {
  const text = `(Source: Fixture Press)\n\n${ENGLISH}\n[Written by Fixture]`;
  expect(await translatedText(text, 'fr')).toBe("C'est « 1 »");
  expect(await translatedText(text, 'fr')).toBe("C'est « 1 »");
  expect(asked).toEqual([`en|fr ${ENGLISH}`]);
  expect(await translatedText(ENGLISH, 'en')).toBeNull();
  expect(asked).toHaveLength(1);
});

it('stops asking once the daily limit is reached', async () => {
  status = 429;
  await expect(translatedText('The sea and the wind of the north.', 'fr')).rejects.toThrow();
  await expect(translatedText('The moon and the sun of the south.', 'fr')).rejects.toThrow();
  expect(asked).toHaveLength(1);
});
