export const JARS = [{ id: 'movies', color: '#d98457' }] as const

export type Jar = (typeof JARS)[number]
