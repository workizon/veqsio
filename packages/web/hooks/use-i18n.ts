import { useCallback, useEffect, useSyncExternalStore } from 'react'
import { usePublicSettings } from '@/hooks/use-instance-settings'
import { setActiveTr } from '@/lib/tr'
import { resolveLocale, isLocale, translate, fill, setActiveLocale, type I18nVars, type LocaleId } from '@/lib/i18n'

export type { Tr } from '@/lib/tr'

const KEY = 'veqsio.locale'
const listeners = new Set<() => void>()
const noSubscribe = () => () => {}
const readBrowserLanguage = () => (typeof navigator === 'undefined' ? null : navigator.language)
const read = () => (typeof window === 'undefined' ? null : window.localStorage.getItem(KEY))

/** The API answers errors in the chosen language: it reads this cookie (the choice itself stays in localStorage for the app). */
function writeLocaleCookie(locale: string | null) {
  if (typeof document === 'undefined') return
  document.cookie = locale ? `${KEY}=${locale}; path=/; max-age=31536000; SameSite=Lax` : `${KEY}=; path=/; max-age=0; SameSite=Lax`
}

/** The user's own language choice, or null to follow the instance default / browser language. */
export function setUserLocale(locale: LocaleId | null) {
  if (locale) window.localStorage.setItem(KEY, locale); else window.localStorage.removeItem(KEY)
  writeLocaleCookie(locale)
  listeners.forEach((l) => l())
  saveLocaleOnServer(locale)
}

/** A language chosen in this browser before the server kept it (or in another session): tell the server once the account is known. */
export function syncLocaleWithServer(serverLocale: string | null | undefined) {
  const own = read()
  if (own && isLocale(own) && own !== serverLocale) saveLocaleOnServer(own)
}

/**
 * The server renders e-mails, so it has to know the choice too: stored on the user (best effort; a signed-out visitor on the sign-in page has no
 * account to store it on and the request is refused, which is fine).
 */
export function saveLocaleOnServer(locale: LocaleId | null) {
  if (typeof window === 'undefined') return
  void fetch('/rest/api/2/myself', {
    method: 'PUT', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ locale }),
  }).catch(() => {})
}

/**
 * The instance's default language from the public settings. Outside a QueryClientProvider (server rendering of a single component in a test, a storybook) there is
 * no settings cache: then there is no instance default, and the personal choice or the browser language decides. The provider is present for the lifetime of the
 * app, so this never switches from one case to the other while a component is mounted.
 */
function useInstanceLanguage(): string | undefined {
  try { return usePublicSettings().data?.defaultLanguage } catch { return undefined }
}

/**
 * Current interface language and the `tr()` function: `tr('Create issue')`. Order of precedence: personal choice,
 * instance default language, browser language, English. Missing translations fall back to the English text.
 */
export function useI18n() {
  const stored = useSyncExternalStore((cb) => { listeners.add(cb); return () => { listeners.delete(cb) } }, read, () => null)
  const instance = useInstanceLanguage()
  // Read through the same mechanism as the stored choice: the server (and the hydration pass) see null, the browser language applies right after hydration.
  // Reading navigator.language directly while rendering made the first client render differ from the server HTML (React error #418) in every non-English browser.
  const browser = useSyncExternalStore(noSubscribe, readBrowserLanguage, () => null)
  const locale = resolveLocale(stored, instance, browser)
  useEffect(() => { writeLocaleCookie(isLocale(stored) ? stored : null) }, [stored])
  setActiveLocale(locale)
  const tr = useCallback((text: string, vars?: I18nVars) => fill(translate(locale, text), vars), [locale])
  setActiveTr(tr)
  return { locale, tr, stored }
}
