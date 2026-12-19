const STORAGE_KEY = 'megabrowser.mutedSites.v1';

function readSet(): Set<string> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return new Set();
    const list = JSON.parse(raw);
    return Array.isArray(list) ? new Set(list.filter((x): x is string => typeof x === 'string')) : new Set();
  } catch {
    return new Set();
  }
}

const mutedHosts = readSet();

function persist(): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify([...mutedHosts]));
  } catch {
    void 0;
  }
}

export function siteKeyOfUrl(url: string): string | null {
  if (!url || !/^https?:\/\//i.test(url)) return null;
  try {
    return new URL(url).hostname.toLowerCase() || null;
  } catch {
    return null;
  }
}

export function isSiteMuted(url: string): boolean {
  const key = siteKeyOfUrl(url);
  return key ? mutedHosts.has(key) : false;
}

export function setSiteMuted(url: string, muted: boolean): string | null {
  const key = siteKeyOfUrl(url);
  if (!key) return null;
  if (muted) mutedHosts.add(key);
  else mutedHosts.delete(key);
  persist();
  return key;
}
