const messages = {
  en: {
    tagline: 'Ideas for two, crumpled up in jars.',
    signIn: 'Sign in with Google',
    refused: 'This Google account has no access to Crinkle.',
    failed: 'Signing in did not work. Please try again.',
    hello: (name: string) => `Hello, ${name}`,
    signOut: 'Sign out',
    signOutOthers: 'Sign out my other devices',
    othersSignedOut: 'Your other devices are signed out.',
    unreachable: 'Crinkle cannot be reached.',
    retry: 'Try again',
  },
  de: {
    tagline: 'Ideen für zwei, zerknüllt im Glas.',
    signIn: 'Mit Google anmelden',
    refused: 'Dieses Google-Konto hat keinen Zugang zu Crinkle.',
    failed: 'Die Anmeldung hat nicht geklappt. Bitte noch einmal versuchen.',
    hello: (name: string) => `Hallo, ${name}`,
    signOut: 'Abmelden',
    signOutOthers: 'Meine anderen Geräte abmelden',
    othersSignedOut: 'Deine anderen Geräte sind abgemeldet.',
    unreachable: 'Crinkle ist gerade nicht erreichbar.',
    retry: 'Noch einmal versuchen',
  },
}

export type Language = keyof typeof messages
export type Messages = (typeof messages)[Language]

export function browserLanguage(): Language {
  const known = navigator.languages.map((tag) => tag.split('-')[0]).find((code) => code === 'de' || code === 'en')
  return known === 'de' ? 'de' : 'en'
}

export function messagesFor(language: Language): Messages {
  return messages[language]
}
