import type { Item } from './types';

function normalize(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
}

function isSubsequence(needle: string, haystack: string): boolean {
  let i = 0;
  for (const ch of haystack) { if (ch === needle[i]) i++; if (i === needle.length) return true; }
  return needle.length === 0;
}

function editDistance(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cur = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = cur;
    }
  }
  return row[b.length];
}

/**
 * ASR-spelling-tolerant token match: Sarvam hears "batten" as "baton", so a
 * spoken token also matches a field token within a small edit distance
 * (none for ≤3 chars, 1 for 4, 2 for ≥5) or as a substring either way.
 */
function tokenMatches(qToken: string, fieldToken: string): boolean {
  if (fieldToken.includes(qToken) || qToken.includes(fieldToken)) return true;
  const max = qToken.length <= 3 ? 0 : qToken.length === 4 ? 1 : 2;
  if (!max || Math.abs(qToken.length - fieldToken.length) > max) return false;
  return editDistance(qToken, fieldToken) <= max;
}

function everyTokenMatches(qTokens: string[], normalizedField: string): boolean {
  const fieldTokens = normalizedField.split(' ').filter(Boolean);
  return qTokens.every((t) => fieldTokens.some((ft) => tokenMatches(t, ft)));
}

function scoreItem(item: Item, query: string): number {
  const q = normalize(query);
  if (!q) return 1;
  const fields: Array<[string, number]> = [
    [item.name, 5], [item.brand, 4], [item.model, 4], [item.category, 3],
    ...item.aliases.map((a): [string, number] => [a, 6]),
  ];
  let best = 0;
  for (const [raw, weight] of fields) {
    const f = normalize(raw);
    if (!f) continue;
    if (f === q) best = Math.max(best, weight * 4);
    else if (f.includes(q)) best = Math.max(best, weight * 3);
    else if (everyTokenMatches(q.split(' '), f)) best = Math.max(best, weight * 2);
    else if (q.replace(/ /g, '').length >= 4 && isSubsequence(q.replace(/ /g, ''), f.replace(/ /g, ''))) best = Math.max(best, weight);
  }
  // Compact match: "tubelight" should hit "tube light"
  const joined = normalize([item.name, item.category, ...item.aliases].join(' ')).replace(/ /g, '');
  if (joined.includes(q.replace(/ /g, ''))) best = Math.max(best, 10);
  // Tokens spread across fields: "ANCHOR 16a" -> brand + model
  const all = normalize(fields.map(([f]) => f).join(' '));
  const qTokens = q.split(' ');
  if (qTokens.every((t) => all.includes(t))) best = Math.max(best, 12);
  else if (everyTokenMatches(qTokens, all)) best = Math.max(best, 8); // ASR misspellings, e.g. "baton" for "batten"
  return best;
}

export function searchItems(items: Item[], query: string, category = 'All'): Item[] {
  return items
    .filter((i) => i.active && (category === 'All' || i.category === category))
    .map((item) => ({ item, score: scoreItem(item, query) }))
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score || a.item.name.localeCompare(b.item.name))
    .map((r) => r.item);
}

export function categoriesOf(items: Item[]): string[] {
  return ['All', ...Array.from(new Set(items.filter((i) => i.active).map((i) => i.category))).sort()];
}
