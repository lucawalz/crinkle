import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import { changesOf, checkNews } from '../scripts/write-news.ts'
import news from './news.json'

const LAST_RELEASE_WITHOUT_NEWS = '0.3.0'

test('the released version says what is new in both languages', () => {
  const version: string = JSON.parse(readFileSync('../../../.release-please-manifest.json', 'utf8'))['.']
  if (version === LAST_RELEASE_WITHOUT_NEWS) return
  expect(news).toHaveProperty([version])
})

test('all news is complete', () => {
  for (const each of Object.values(news)) checkNews(each as Parameters<typeof checkNews>[0])
})

test('only the changes of the wanted version are read, without links', () => {
  const changelog = `# Changelog

## [0.5.0](https://example.com/compare) (2026-12-30)


### Features

* **web:** draw twice ([abc1234](https://example.com/commit))

## [0.4.0](https://example.com/compare) (2026-12-28)

* older
`
  expect(changesOf(changelog, '0.5.0')).toBe('### Features\n\n* **web:** draw twice')
  expect(() => changesOf(changelog, '0.6.0')).toThrow('0.6.0')
})

test.each([[null], [{ en: [], de: [] }], [{ en: ['One'], de: [] }], [{ en: [' '], de: ['Eins'] }], [{ en: ['x'.repeat(121)], de: ['Eins'] }]])('incomplete news %j is refused', (each) => {
  expect(() => checkNews(each)).toThrow()
})
