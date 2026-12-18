/**
 * Retrieval scoring.
 *
 * Word-level overlap using the built-in `Intl.Segmenter` (no dependency, no API
 * call), with a character-bigram fallback for runtimes without it. This is still
 * lexical — synonyms remain a known gap — but word tokens are a better signal
 * than character bigrams for Chinese, where common characters otherwise create
 * matches between unrelated sentences.
 *
 * Embeddings remain an upgrade path, not a prerequisite.
 */
const PUNCT = /[\s，。；：、！？（）()【】「」"'`~!@#$%^&*+=|\\/<>,.:;?\-_\[\]{}…]/g;

/** Function words that carry no topic signal; removing them cuts noise. */
const STOPWORDS = new Set([
  "的", "了", "是", "和", "在", "为", "有", "与", "及", "或", "等", "个", "这", "那",
  "吗", "呢", "吧", "啊", "也", "就", "都", "而", "但", "并", "且", "则", "于", "之",
  "其", "我", "你", "他", "她", "它", "们", "一个",
]);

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

const segmenter: Intl.Segmenter | undefined =
  typeof Intl !== "undefined" && "Segmenter" in Intl
    ? new Intl.Segmenter("zh", { granularity: "word" })
    : undefined;

/**
 * Splits text into word-like tokens (CJK words, latin words, numbers).
 *
 * ICU's Chinese word breaker knows common words but returns single characters
 * for unknown ones (超时 → 超, 时). Runs of consecutive single CJK characters are
 * therefore merged back into character bigrams, which keeps dictionary words
 * when available and the old bigram signal when not.
 */
export function tokenize(text: string): string[] {
  if (segmenter === undefined) return bigramsOf(text);

  const tokens: string[] = [];
  let singles: string[] = [];

  const flush = (): void => {
    if (singles.length === 1) {
      tokens.push(singles[0] as string);
    } else {
      for (let i = 0; i < singles.length - 1; i += 1) {
        tokens.push(`${singles[i]}${singles[i + 1]}`);
      }
    }
    singles = [];
  };

  for (const segment of segmenter.segment(text.toLowerCase())) {
    if (!segment.isWordLike) {
      flush();
      continue;
    }
    const piece = segment.segment;
    if ([...piece].length === 1 && /[\u4e00-\u9fff]/.test(piece)) {
      singles.push(piece);
    } else {
      flush();
      tokens.push(piece);
    }
  }
  flush();
  return tokens;
}

function contentTokens(text: string): string[] {
  return tokenize(text).filter((token) => !STOPWORDS.has(token));
}

/** Relevance of `candidate` to `query`, 0..1. */
export function scoreRelevance(query: string, candidate: string): number {
  const queryTokens = new Set(contentTokens(query));
  if (queryTokens.size === 0) return 0;

  const candidateTokens = new Set(contentTokens(candidate));
  if (candidateTokens.size === 0) return 0;

  let overlap = 0;
  for (const token of candidateTokens) {
    if (queryTokens.has(token)) overlap += 1;
  }

  const coverage = overlap / candidateTokens.size;
  const recall = overlap / queryTokens.size;
  return Math.min(1, coverage * 0.5 + recall * 0.5);
}

/** Cosine similarity of two vectors, 0 when either is empty or zero-length. */
export function cosineSimilarity(a: number[], b: number[]): number {
  const length = Math.min(a.length, b.length);
  if (length === 0) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < length; i += 1) {
    const x = a[i] as number;
    const y = b[i] as number;
    dot += x * y;
    normA += x * x;
    normB += y * y;
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / Math.sqrt(normA * normB);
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
