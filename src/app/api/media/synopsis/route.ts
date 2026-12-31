export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
import { json, route } from '@/lib/api';
import { mediaId } from '@/lib/validation';
import { preferredSourceLanguage } from '@/lib/source-preferences';
import { localizedSynopsis } from '@/lib/synopsis';

/** A work's synopsis in the interface language (`text: null`: it already is). */
export const GET = route(async (r) => {
  const id = mediaId.parse(new URL(r.url).searchParams.get('id'));
  const text = await localizedSynopsis(id, preferredSourceLanguage() ?? 'en', r.signal);
  return json({ text });
});
