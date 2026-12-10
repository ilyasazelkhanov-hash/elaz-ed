/**
 * Traffic source tag and campaign code at the end of a start parameter: `<param>_src<tag>_k<code>`.
 * The list lives in one place for the app and the Edge API: supabase/functions/_shared/entry-sources.ts.
 * public/entry-source.js repeats the tags for the static pages; tests/entry-source.test.mjs keeps them equal.
 */
export {
 ENTRY_CODE,
 ENTRY_ROUTE_KINDS,
 ENTRY_SOURCES,
 START_PARAM_LIMIT,
 UNKNOWN_SOURCE,
 cleanEntryCode,
 cleanEntryRoute,
 cleanEntryTag,
 entryRouteKind,
 isEntrySourceTag,
 splitEntrySource,
 withEntrySource,
} from '../../supabase/functions/_shared/entry-sources.ts'
export type { EntryRouteKind, EntrySource, EntrySourceTag, EntrySplit } from '../../supabase/functions/_shared/entry-sources.ts'
