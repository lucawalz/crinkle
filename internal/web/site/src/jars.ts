export type MatchSource = 'titles' | 'books'

export const TYPING_PAUSES_MS: Record<MatchSource | 'places', number> = { titles: 300, books: 800, places: 600 }

export type Tone = 'light' | 'dark'

export type Paper = { fill: string; deep: string; ink: string }

export type Jar = {
  id: 'movies' | 'books' | 'activities' | 'cooking' | 'food' | 'tours' | 'travel'
  papers: Record<Tone, Paper>
  matchSource?: MatchSource
  recipe?: true
  places?: true
  routes?: true
}

export const JARS: Jar[] = [
  {
    id: 'movies',
    papers: { light: { fill: '#ffc93c', deep: '#a85a00', ink: '#1f1400' }, dark: { fill: '#2f55d4', deep: '#14277f', ink: '#ffffff' } },
    matchSource: 'titles',
  },
  {
    id: 'books',
    papers: { light: { fill: '#ffaabb', deep: '#b8405f', ink: '#2b0512' }, dark: { fill: '#a3223f', deep: '#4d0820', ink: '#ffffff' } },
    matchSource: 'books',
  },
  {
    id: 'activities',
    papers: { light: { fill: '#ff8f45', deep: '#a33a08', ink: '#241000' }, dark: { fill: '#27408b', deep: '#0e1a4d', ink: '#ffffff' } },
    places: true,
  },
  {
    id: 'cooking',
    papers: { light: { fill: '#ffae2b', deep: '#a04a00', ink: '#241400' }, dark: { fill: '#7a3270', deep: '#35103a', ink: '#ffffff' } },
    recipe: true,
  },
  {
    id: 'food',
    papers: { light: { fill: '#93dfc4', deep: '#1f7a62', ink: '#04231a' }, dark: { fill: '#c22f20', deep: '#650f08', ink: '#ffffff' } },
    places: true,
  },
  {
    id: 'tours',
    papers: { light: { fill: '#cde05c', deep: '#6d7d0c', ink: '#161c00' }, dark: { fill: '#2a6034', deep: '#0c2c17', ink: '#ffffff' } },
    places: true,
    routes: true,
  },
  {
    id: 'travel',
    papers: { light: { fill: '#8ccbf5', deep: '#1f6aa8', ink: '#04192b' }, dark: { fill: '#4f3a9c', deep: '#211250', ink: '#ffffff' } },
    places: true,
  },
]
