const TRACKING_PARAMS = new Set([
  'fbclid',
  'gclid',
  'dclid',
  'gbraid',
  'wbraid',
  'yclid',
  'ysclid',
  'msclkid',
  'mc_cid',
  'mc_eid',
  'igshid',
  'si',
  'spm',
  'ref_src',
  'ref_url',
  'mkt_tok',
  '_hsenc',
  '_hsmi',
  'vero_id',
  'oly_anon_id',
  'oly_enc_id',
  'rb_clickid',
  's_cid',
  'twclid',
]);

export function cleanTrackingUrl(raw: string): string {
  if (!raw || !/^https?:\/\//i.test(raw)) return raw;
  try {
    const parsed = new URL(raw);
    let changed = false;
    for (const key of [...parsed.searchParams.keys()]) {
      const lower = key.toLowerCase();
      if (lower.startsWith('utm_') || TRACKING_PARAMS.has(lower)) {
        parsed.searchParams.delete(key);
        changed = true;
      }
    }
    return changed ? parsed.toString() : raw;
  } catch {
    return raw;
  }
}

export function hasTrackingParams(raw: string): boolean {
  return cleanTrackingUrl(raw) !== raw;
}
