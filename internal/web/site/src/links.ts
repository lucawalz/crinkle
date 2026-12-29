import type { Messages } from './messages.ts'

const WITHOUT_SCHEME = /^[^\s/:@]+\.[^\s/:@]{2,}(\/\S*)?$/
const INSTAGRAM = /(^|\.)instagram\.com$/

export function webAddress(link: string): string | undefined {
  const address = URL.parse(WITHOUT_SCHEME.test(link.trim()) ? `https://${link.trim()}` : link)
  return address && ['http:', 'https:'].includes(address.protocol) ? address.href : undefined
}

export function linkName(address: string, text: Messages): string {
  const host = URL.parse(address)?.hostname ?? address
  return INSTAGRAM.test(host) ? text.openOnInstagram : host.replace(/^www\./, '')
}
