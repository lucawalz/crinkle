export const JARS = [{ id: 'movies', color: '#d98457' }] as const

export const MATCHING_JAR = JARS[0]

export type Jar = (typeof JARS)[number]
