function scoreToken(hay: string, token: string): number {
  const idx = hay.indexOf(token);
  if (idx === 0) return 110;
  if (idx > 0) {
    const prev = hay[idx - 1];
    return prev === ' ' || prev === '/' || prev === '.' || prev === '-' || prev === '_' ? 80 : 50;
  }
  let ti = 0;
  let consecutive = 0;
  let bonus = 0;
  for (let hi = 0; hi < hay.length && ti < token.length; hi += 1) {
    if (hay[hi] === token[ti]) {
      ti += 1;
      consecutive += 1;
      bonus += consecutive > 1 ? 6 : 2;
    } else {
      consecutive = 0;
    }
  }
  return ti === token.length ? Math.min(45, 18 + bonus) : 0;
}

export function scoreFuzzyEntry(
  title: string,
  subtitle: string,
  searchText: string,
  query: string,
  kind: 'tab' | 'group' | 'closed' | 'bookmark' | 'history' | 'action',
): number {
  const tokens = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!tokens.length) return kind === 'tab' ? 10 : 1;
  const tLow = title.toLowerCase();
  const sLow = subtitle.toLowerCase();
  const aLow = `${tLow} ${sLow} ${searchText.toLowerCase()}`;
  let total = 0;
  for (const token of tokens) {
    const inTitle = scoreToken(tLow, token);
    const inSub = scoreToken(sLow, token);
    const inAll = inTitle || inSub ? 0 : scoreToken(aLow, token);
    const best = Math.max(inTitle * 2, inSub, inAll);
    if (best === 0) return 0;
    total += best;
  }
  if (kind === 'tab') total += 24;
  else if (kind === 'bookmark') total += 12;
  else if (kind === 'action') total += 8;
  return total;
}
