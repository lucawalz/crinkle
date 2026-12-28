import list from './news.json'
import type { Language } from './messages.ts'
import { knownPerson, rememberNews, seenNews } from './waiting.ts'

export type News = Record<Language, string[]>

export const news: Record<string, News> = list

const MOST_VERSIONS_AT_ONCE = 3

const compare = new Intl.Collator('en', { numeric: true }).compare

export const newsVersions = Object.keys(news).sort((a, b) => compare(b, a))

export function unseenNews(): string[] {
  const seen = seenNews()
  if (!seen) return knownPerson() ? newsVersions.slice(0, 1) : []
  return newsVersions.filter((version) => compare(version, seen) > 0).slice(0, MOST_VERSIONS_AT_ONCE)
}

export function markNewsSeen() {
  if (newsVersions.length) rememberNews(newsVersions[0])
}
