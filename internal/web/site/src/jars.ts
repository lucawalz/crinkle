export type Jar = {
  id: 'movies' | 'books' | 'activities' | 'cooking' | 'food' | 'tours' | 'travel'
  color: string
  titleMatches?: true
  recipe?: true
}

export const JARS: Jar[] = [
  { id: 'movies', color: '#d98457', titleMatches: true },
  { id: 'books', color: '#8daab8' },
  { id: 'activities', color: '#e0b04a' },
  { id: 'cooking', color: '#c96f62', recipe: true },
  { id: 'food', color: '#a06a92' },
  { id: 'tours', color: '#93aa76' },
  { id: 'travel', color: '#70a59c' },
]
