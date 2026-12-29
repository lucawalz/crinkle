import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import Anthropic from '@anthropic-ai/sdk'
import { jsonSchemaOutputFormat } from '@anthropic-ai/sdk/helpers/json-schema'

type News = { en: string[]; de: string[] }

const MODEL = 'claude-haiku-5-5'
const MAX_TOKENS = 16_000
const MOST_LINES = 3
const LONGEST_LINE = 120
const MOST_ATTEMPTS = 3
const NEWS_FILE = 'internal/web/site/src/news.json'

const TASK = `You write the "What's new" note of Crinkle, a small phone app in which two people collect ideas as crumpled paper notes in seven fishbowls and draw one when they cannot decide what to do.

From the changelog of one release, write what these two people will notice, in English and in German.

- One to ${MOST_LINES} lines per language, the most noticeable change first. Both languages have the same lines in the same order.
- Each line is one or two short, plain sentences, at most ${LONGEST_LINE} characters, without markup, emoji or exclamation marks.
- Say what the app does now, not how it was built. Leave out purely technical changes.
- Claim nothing that the changelog does not say. If nothing in it is noticeable, write one line saying that there are small improvements behind the scenes.
- Write the German text as a native speaker would, not as a translation. Address the two people as "ihr". A jar is a "Glas", a note is a "Zettel".`

export function changesOf(changelog: string, version: string): string {
  const section = changelog.split(/^## /m).find((each) => each.startsWith(`[${version}]`))
  const changes = section?.split('\n').slice(1).join('\n').replace(/ \(\[[^\]]*\]\([^)]*\)\)/g, '').trim()
  if (!changes) throw new Error(`the changelog says nothing about ${version}`)
  return changes
}

export function checkNews(news?: Partial<News> | null): News {
  const { en = [], de = [] } = news ?? {}
  if (en.length !== de.length) throw new Error('the two languages have a different number of lines')
  if (en.length < 1 || en.length > MOST_LINES) throw new Error(`expected 1 to ${MOST_LINES} lines, got ${en.length}`)
  for (const line of [...en, ...de]) {
    if (!line.trim() || line.length > LONGEST_LINE) throw new Error(`a line is empty or too long: "${line}"`)
  }
  return { en, de }
}

async function askClaude(changes: string, claude = new Anthropic(), attempt = 1): Promise<News> {
  const lines = { type: 'array', items: { type: 'string' } } as const
  const reply = await claude.messages.parse({
    model: MODEL,
    max_tokens: MAX_TOKENS,
    system: TASK,
    messages: [{ role: 'user', content: changes }],
    output_config: {
      format: jsonSchemaOutputFormat({ type: 'object', properties: { en: lines, de: lines }, required: ['en', 'de'], additionalProperties: false }),
    },
  })
  if (reply.stop_reason !== 'end_turn') throw new Error(`Claude stopped early: ${reply.stop_reason}`)
  try {
    return checkNews(reply.parsed_output)
  } catch (error) {
    if (attempt === MOST_ATTEMPTS) throw error
    console.warn(`attempt ${attempt} was refused:`, error)
    return askClaude(changes, claude, attempt + 1)
  }
}

if (import.meta.main) {
  const [main, release] = process.argv.slice(2)
  if (!main || !release) throw new Error('usage: write-news.ts <main checkout> <release checkout>')
  const readJson = (...path: string[]) => JSON.parse(readFileSync(join(...path), 'utf8'))
  const version: string = readJson(release, '.release-please-manifest.json')['.']
  const written: Record<string, News> = readJson(release, NEWS_FILE)
  const news = readJson(main, NEWS_FILE)[version] ?? written[version] ?? (await askClaude(changesOf(readFileSync(join(release, 'CHANGELOG.md'), 'utf8'), version)))
  writeFileSync(join(release, NEWS_FILE), `${JSON.stringify({ ...written, [version]: news }, null, 2)}\n`)
  console.log(version, news)
}
