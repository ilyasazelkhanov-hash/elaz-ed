/**
 * Traffic source tag at the end of a start parameter: `<param>_src<tag>` or just `src<tag>`.
 * The tag says where a link was published. It is never an account, a campaign text or a raw referrer.
 * public/entry-source.js keeps the same tags for the static pages: change both together.
 */
export const ENTRY_SOURCES = {ig: 'instagram', tg: 'telegram_channel', me: 'author_page', yt: 'youtube', tt: 'tiktok'} as const
export type EntrySourceTag = keyof typeof ENTRY_SOURCES
export type EntrySource = typeof ENTRY_SOURCES[EntrySourceTag]

/** Bot /start and startapp carry at most 64 URL-safe characters. */
export const START_PARAM_LIMIT = 64
const suffix = /(?:^|_)src(ig|tg|me|yt|tt)$/

export function splitEntrySource(value: unknown): {param: string; tag: EntrySourceTag | null; source: EntrySource | null} {
 if (typeof value !== 'string') return {param: '', tag: null, source: null}
 const match = suffix.exec(value)
 if (!match) return {param: value, tag: null, source: null}
 const tag = match[1] as EntrySourceTag
 return {param: value.slice(0, match.index), tag, source: ENTRY_SOURCES[tag]}
}

/** Adds the tag only when the result still fits the transport: a cut parameter would lose the route. */
export function withEntrySource(param: string, tag: EntrySourceTag | null): string {
 if (!tag || !(tag in ENTRY_SOURCES) || splitEntrySource(param).tag) return param
 const tagged = param ? `${param}_src${tag}` : `src${tag}`
 return tagged.length <= START_PARAM_LIMIT ? tagged : param
}
