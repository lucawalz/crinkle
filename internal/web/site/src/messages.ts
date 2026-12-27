import type { Note } from './api.ts'

export const messages = {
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
    jars: { movies: 'Movies & series' },
    count: (notes: number) => (notes === 1 ? '1 note' : `${notes} notes`),
    account: 'Account',
    drawAny: 'Open any note',
    unfold: 'Unfold it',
    pullApart: 'Pull the paper apart',
    drawOffline: 'Drawing needs a connection. Please try again.',
    openNote: 'To the open note',
    outcomes: { done: 'Done', jar: 'Back in the jar', binned: 'Throw away' },
    settled: { done: 'Done!', jar: 'It is back in the jar.', binned: 'Thrown away.' },
    changed: 'This has changed in the meantime.',
    toShelf: 'Shelf',
    toJar: 'To the jar',
    cancel: 'Cancel',
    newIdea: 'New idea',
    seeAll: 'See all notes',
    empty: 'Nothing in here yet.',
    firstNote: 'Write the first note',
    search: 'Search',
    notFound: 'No note found',
    idea: 'Idea',
    writeIdea: 'Write down your idea',
    tapJar: 'Then tap a jar',
    putInJar: 'Put it in the jar',
    saved: (jar: string) => `It is in the jar “${jar}”.`,
    duplicate: (author: string) => `This is already in the jar, added by ${author}.`,
    tooLong: 'That is too long. Please shorten it.',
    edit: 'Edit',
    details: 'Details',
    link: 'Link',
    save: 'Save',
    lists: { done: 'Memories', binned: 'Bin' },
    nothingSettled: { done: 'No memories yet.', binned: 'The bin is empty.' },
    binLimit: 'Notes are deleted for good after 30 days.',
    settledOn: { done: (date: string) => `Done on ${date}`, binned: (date: string) => `Thrown away on ${date}` },
    again: 'Again sometime?',
    comment: 'Comment',
    addComment: 'Add a comment',
    editComment: 'Edit comment',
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
    jars: { movies: 'Filme & Serien' },
    count: (notes: number) => `${notes} Zettel`,
    account: 'Konto',
    drawAny: 'Irgendeinen öffnen',
    unfold: 'Aufklappen',
    pullApart: 'Zieh das Papier auseinander',
    drawOffline: 'Zum Ziehen brauchst du eine Verbindung. Bitte noch einmal versuchen.',
    openNote: 'Zum offenen Zettel',
    outcomes: { done: 'Gemacht', jar: 'Zurück ins Glas', binned: 'Wegwerfen' },
    settled: { done: 'Gemacht!', jar: 'Liegt wieder im Glas.', binned: 'Weggeworfen.' },
    changed: 'Das hat sich inzwischen geändert.',
    toShelf: 'Regal',
    toJar: 'Zum Glas',
    cancel: 'Abbrechen',
    newIdea: 'Neue Idee',
    seeAll: 'Alle Zettel ansehen',
    empty: 'Hier ist noch nichts drin.',
    firstNote: 'Schreib den ersten Zettel',
    search: 'Suchen',
    notFound: 'Kein Zettel gefunden',
    idea: 'Idee',
    writeIdea: 'Schreib deine Idee auf',
    tapJar: 'Dann tipp auf ein Glas',
    putInJar: 'Ins Glas damit',
    saved: (jar: string) => `Liegt im Glas „${jar}“.`,
    duplicate: (author: string) => `Das liegt schon im Glas, von ${author}.`,
    tooLong: 'Das ist zu lang. Bitte kürzen.',
    edit: 'Bearbeiten',
    details: 'Details',
    link: 'Link',
    save: 'Speichern',
    lists: { done: 'Erinnerungen', binned: 'Papierkorb' },
    nothingSettled: { done: 'Noch keine Erinnerungen.', binned: 'Der Papierkorb ist leer.' },
    binLimit: 'Nach 30 Tagen werden Zettel endgültig gelöscht.',
    settledOn: { done: (date: string) => `Gemacht am ${date}`, binned: (date: string) => `Weggeworfen am ${date}` },
    again: 'Irgendwann noch mal?',
    comment: 'Kommentar',
    addComment: 'Kommentar schreiben',
    editComment: 'Kommentar bearbeiten',
  },
}

export type Language = keyof typeof messages
export type Messages = (typeof messages)[Language]

export function browserLanguage(): Language {
  const codes = navigator.languages.map((tag) => tag.split('-')[0])
  return codes.find((code): code is Language => code in messages) ?? 'en'
}

export function signature(note: Note, language: Language): string {
  const time = new Intl.DateTimeFormat(language, { dateStyle: 'long', timeStyle: 'short' })
  return `${note.author}, ${time.format(new Date(note.createdAt))}`
}

export function settledOn(note: Note, text: Messages, language: Language): string | undefined {
  if (!note.settledAt || (note.state !== 'done' && note.state !== 'binned')) return
  return text.settledOn[note.state](new Intl.DateTimeFormat(language, { dateStyle: 'long' }).format(new Date(note.settledAt)))
}
