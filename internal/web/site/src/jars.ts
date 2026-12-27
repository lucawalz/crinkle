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
  { id: 'movies', color: '#d98457', matchSource: 'titles' },
  { id: 'books', color: '#8daab8', matchSource: 'books' },
  { id: 'activities', color: '#e0b04a', places: true },
  { id: 'cooking', color: '#c96f62', recipe: true },
  { id: 'food', color: '#a06a92', places: true },
  { id: 'tours', color: '#93aa76', places: true, routes: true },
  { id: 'travel', color: '#70a59c', places: true },
]
