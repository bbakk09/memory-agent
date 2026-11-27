/**
 * Retrieval scoring.
 *
 * Keyword/bigram overlap rather than embeddings, for v0.1. Rationale: no extra
 * API call, no vector store, fully explainable ("why did this hit?"), and the
 * dataset is small enough that brute force is fine. Embeddings are an upgrade
 * path, not a prerequisite.
 */
const PUNCT = /[\s，。；：、！？（）()【】「」"'`~!@#$%^&*+=|\\/<>,.:;?\-_\[\]{}…]/g;

export function normalizeForSearch(text: string): string {
  return text.toLowerCase().replace(PUNCT, "");
}

export function bigramsOf(text: string): string[] {
  const chars = [...normalizeForSearch(text)];
  const grams: string[] = [];
  for (let i = 0; i < chars.length - 1; i += 1) grams.push(`${chars[i]}${chars[i + 1]}`);
  // Single-character CJK terms still matter for very short queries.
  if (grams.length === 0 && chars.length === 1) grams.push(chars[0] as string);
  return grams;
}

/** Relevance of `candidate` to `query`, 0..1. */
export function scoreRelevance(query: string, candidate: string): number {
  const queryGrams = new Set(bigramsOf(query));
  if (queryGrams.size === 0) return 0;

  const candidateGrams = bigramsOf(candidate);
  if (candidateGrams.length === 0) return 0;

  const hits = candidateGrams.filter((gram) => queryGrams.has(gram)).length;
  const coverage = hits / candidateGrams.length;

  const queryHits = [...queryGrams].filter((gram) => normalizeForSearch(candidate).includes(gram)).length;
  const recall = queryHits / queryGrams.size;

  return Math.min(1, coverage * 0.5 + recall * 0.5);
}

export interface RankableItem {
  id: string;
  content: string;
}

export interface RankedItem<T extends RankableItem> {
  item: T;
  score: number;
}

export function rankItems<T extends RankableItem>(
  query: string,
  items: T[],
  limit = 5,
): RankedItem<T>[] {
  return items
    .map((item) => ({ item, score: scoreRelevance(query, item.content) }))
    .filter((entry) => entry.score > 0.12)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}
