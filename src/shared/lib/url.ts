export const NEWTAB_URL = 'megabrowser://newtab';

export function hostOf(url: string): string {
  try {
    return new URL(url).host || url;
  } catch {
    return url;
  }
}

export function displayUrl(raw: string): string {
  if (!raw || !raw.includes('%')) return raw;
  try {
    return decodeURI(raw);
  } catch {
    return raw.replace(/(?:%[0-9a-fA-F]{2})+/g, (chunk) => {
      try {
        return decodeURI(chunk);
      } catch {
        return chunk;
      }
    });
  }
}

export function letterOf(text: string): string {
  const host = hostOf(text).replace(/^www\./, '');
  return (host[0] ?? '?').toUpperCase();
}

export function safeIconUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  if (/^data:image\/(png|jpeg|jpg|webp|gif|x-icon|vnd\.microsoft\.icon);base64,/i.test(url)) return url;
  if (/^https:\/\//i.test(url)) return url;
  return null;
}

export function isAllowedNavigationUrl(url: string, allowFile = false): boolean {
  const value = url.trim();
  if (!value || /[\u0000-\u001f\u007f]/.test(value)) return false;
  if (value === 'about:blank') return true;
  if (/^https?:\/\//i.test(value)) return true;
  if (/^view-source:/i.test(value)) {
    const inner = value.slice(12);
    return !!inner && !/^view-source:/i.test(inner) && isAllowedNavigationUrl(inner, allowFile);
  }
  if (allowFile && /^file:\/\//i.test(value)) return true;
  return false;
}
