export const REMEMBERED_LOGIN_IDENTIFIER_KEY =
  'openmole.login.remembered-identifier';

type PreferenceStorage = Pick<
  Storage,
  'getItem' | 'setItem' | 'removeItem'
>;

function defaultStorage(): PreferenceStorage | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function readRememberedLoginIdentifier(
  storage: PreferenceStorage | null = defaultStorage(),
): string {
  if (!storage) return '';
  try {
    return storage.getItem(REMEMBERED_LOGIN_IDENTIFIER_KEY)?.trim() ?? '';
  } catch {
    return '';
  }
}

export function saveRememberedLoginIdentifier(
  identifier: string,
  remember: boolean,
  storage: PreferenceStorage | null = defaultStorage(),
): void {
  if (!storage) return;
  const normalized = identifier.trim();
  try {
    if (remember && normalized) {
      storage.setItem(REMEMBERED_LOGIN_IDENTIFIER_KEY, normalized);
      return;
    }
    storage.removeItem(REMEMBERED_LOGIN_IDENTIFIER_KEY);
  } catch {
    // Login must remain usable when browser storage is blocked or full.
  }
}
