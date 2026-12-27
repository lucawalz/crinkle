export type MatchSource = 'titles' | 'books'

export const TYPING_PAUSES_MS: Record<MatchSource | 'places', number> = { titles: 300, books: 800, places: 300 }

export type Jar = {
  id: 'movies' | 'books' | 'activities' | 'cooking' | 'food' | 'tours' | 'travel'
  color: string
  matchSource?: MatchSource
  recipe?: true
  places?: true
  routes?: true
}

export const JARS: Jar[] = [
  { id: 'movies', color: '#fa7457', matchSource: 'titles' },
  { id: 'books', color: '#4da3e0', matchSource: 'books' },
  { id: 'activities', color: '#f2b82e', places: true },
  { id: 'cooking', color: '#ec5f8f', recipe: true },
  { id: 'food', color: '#b57ad6', places: true },
  { id: 'tours', color: '#6fbf5a', places: true, routes: true },
  { id: 'travel', color: '#2fb5a5', places: true },
]
