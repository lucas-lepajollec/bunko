export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
import { json, route } from '@/lib/api';
import { animeSeason, animeSeasonQuery } from '@/lib/anime-season';
export const GET = route(async (r) =>
  json(await animeSeason(animeSeasonQuery.parse(Object.fromEntries(new URL(r.url).searchParams)))),
);
