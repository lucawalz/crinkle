export type Jar = {
  id: 'movies' | 'books' | 'activities' | 'cooking' | 'food' | 'tours' | 'travel'
  color: string
  matches?: 'titles' | 'books'
  recipe?: true
}

export const JARS: Jar[] = [
  { id: 'movies', color: '#d98457', matches: 'titles' },
  { id: 'books', color: '#8daab8', matches: 'books' },
  { id: 'activities', color: '#e0b04a' },
  { id: 'cooking', color: '#c96f62', recipe: true },
  { id: 'food', color: '#a06a92' },
  { id: 'tours', color: '#93aa76' },
  { id: 'travel', color: '#70a59c' },
]
