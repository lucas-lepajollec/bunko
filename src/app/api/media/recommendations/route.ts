export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
import { z } from 'zod';
import { json, route } from '@/lib/api';
import { mediaId } from '@/lib/validation';
import { moreRecommendations } from '@/lib/catalog';

/** Further recommendations of a work, after the first page its sheet carries. */
export const GET = route(async (r) => {
  const params = new URL(r.url).searchParams;
  const id = mediaId.parse(params.get('id'));
  const page = z.coerce.number().int().min(2).max(20).parse(params.get('page'));
  return json(await moreRecommendations(id, page, r.signal));
});
