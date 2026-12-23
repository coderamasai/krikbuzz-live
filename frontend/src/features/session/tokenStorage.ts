const KEY = 'krikbuzz-live.token';

/** Browsers can refuse storage, for example in private windows. Then the session lasts until reload. */
export function loadToken(): string | null {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

export function saveToken(token: string | null): void {
  try {
    if (token === null) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, token);
  } catch {
    // Nothing to do: the token stays in memory.
  }
}
