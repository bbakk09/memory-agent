/**
 * Fact extraction: what is worth remembering from a run?
 *
 * Only sentences that carry a *constraint* (numbers, limits, thresholds) or a
 * *rule* (if/then) are kept. Copying whole paragraphs into memory is how a
 * memory layer becomes a net cost — recall gets worse and every later prompt
 * pays for text it does not need.
 *
 * No model call: extraction must be cheap, or the net-cost metric can never be
 * negative.
 */
const CONSTRAINT = /上限|阈值|最多|最少|至少|不超过|不得超过|超时|重试|间隔|次数|秒|分钟|小时|天|%|元|个/;
const RULE = /^(如果|若|当|一旦|否则)/;
const SENTENCE_SPLIT = /[。；;!?！？\n]/;

export interface ExtractedFact {
  content: string;
  /** Rule vs constraint, kept so retrieval can prefer rules for branching. */
  kind: "rule" | "constraint";
}

export function extractFacts(requirements: string, limit = 6): ExtractedFact[] {
  const sentences = requirements
    .split(SENTENCE_SPLIT)
    .map((sentence) => sentence.replace(/^[\s#>*\-·•\d.、)）]+/, "").trim())
    .filter((sentence) => sentence.length >= 6);

  const facts: ExtractedFact[] = [];
  const seen = new Set<string>();

  for (const sentence of sentences) {
    const isRule = RULE.test(sentence);
    const isConstraint = CONSTRAINT.test(sentence);
    if (!isRule && !isConstraint) continue;

    const content = sentence.length > 80 ? `${sentence.slice(0, 80)}…` : sentence;
    if (seen.has(content)) continue;
    seen.add(content);
    facts.push({ content, kind: isRule ? "rule" : "constraint" });
    if (facts.length >= limit) break;
  }

  return facts;
}
