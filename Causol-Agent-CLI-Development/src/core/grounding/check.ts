/**
 * Grounding check: does every node in the diagram have support in the source?
 *
 * Deliberately deterministic (no LLM call) for v0.1:
 *  - a claim is a node label, minus structural start/end nodes
 *  - support = verbatim containment, OR character coverage >= 0.65, OR
 *    character-bigram coverage >= 0.5 of the claim's content characters
 *
 * Why three signals: character coverage tolerates paraphrase ("重试次数已达3次"
 * vs "重试次数上限为 3 次") while bigrams and verbatim matching keep it from
 * accepting sentences that merely share common words ("失败后触发短信告警" only
 * reaches ~0.4 against a source that never mentions 短信/告警).
 *
 * This is a heuristic, not NLI. It is cheap, explainable and reproducible — a
 * model grading its own output would be neither. Known limits are documented in
 * docs/adr/0004-grounding-is-a-heuristic.md.
 */
import type { FlowSpec, GroundingClaim, GroundingReport } from "../types.ts";

const STRUCTURAL_START = /^(开始|起点|启动|start|begin|流程开始)/i;
const STRUCTURAL_END = /(结束|终点|完成|end|finish|流程结束)$/i;

function isStructural(label: string): boolean {
  return STRUCTURAL_START.test(label) || STRUCTURAL_END.test(label);
}
const PUNCT = /[\s，。；：、！？（）()【】「」"'`~!@#$%^&*+=|\\/<>,.:;?\-_\[\]{}…]/g;

/** Function characters that carry no claim by themselves. */
const STOP_CHARS = new Set([..."的了着过地被把将就都也还又再很更最已未并则且后前时吗呢吧啊哦嗯和与或"]);

function normalize(text: string): string {
  return text.toLowerCase().replace(PUNCT, "");
}

function contentChars(text: string): string[] {
  return [...normalize(text)].filter((char) => !STOP_CHARS.has(char));
}

function bigrams(chars: string[]): string[] {
  const grams: string[] = [];
  for (let i = 0; i < chars.length - 1; i += 1) {
    grams.push(`${chars[i]}${chars[i + 1]}`);
  }
  return grams;
}

function ratio(hits: number, total: number): number {
  return total === 0 ? 0 : hits / total;
}

function evidenceFor(chars: string[], requirements: string): string | undefined {
  const grams = bigrams(chars);
  const sentences = requirements.split(/[。；;\n]/).filter((sentence) => sentence.trim().length > 0);

  let best: { score: number; sentence: string } | undefined;
  for (const sentence of sentences) {
    const normalized = normalize(sentence);
    const hits = grams.filter((gram) => normalized.includes(gram)).length;
    const score = ratio(hits, grams.length);
    if (best === undefined || score > best.score) best = { score, sentence: sentence.trim() };
  }

  return best !== undefined && best.score >= 0.4 ? best.sentence : undefined;
}

export interface GroundingOptions {
  /** Minimum supported ratio to pass, 0..1. */
  threshold?: number;
}

export function checkGrounding(
  spec: FlowSpec,
  requirements: string,
  options: GroundingOptions = {},
): GroundingReport {
  const threshold = options.threshold ?? 0.85;
  const sourceSet = new Set(contentChars(requirements));
  const sourceText = normalize(requirements);
  const claims: GroundingClaim[] = [];

  for (const node of spec.nodes) {
    const label = node.label.trim().replace(/[?？。！!：:]+$/u, "");
    if (label.length === 0 || isStructural(label)) continue;

    const chars = contentChars(label);
    const normalizedLabel = normalize(label);

    const verbatim = normalizedLabel.length >= 2 && sourceText.includes(normalizedLabel);
    const charCoverage = ratio(chars.filter((char) => sourceSet.has(char)).length, chars.length);
    const gramCoverage = ratio(
      bigrams(chars).filter((gram) => sourceText.includes(gram)).length,
      bigrams(chars).length,
    );

    const supported = verbatim || charCoverage >= 0.65 || gramCoverage >= 0.5;

    const claim: GroundingClaim = { text: label, supported };
    if (supported) {
      const evidence = evidenceFor(chars, requirements);
      if (evidence !== undefined) claim.evidence = evidence;
    } else {
      claim.reason = `需求文档中无对应描述（字符覆盖 ${(charCoverage * 100).toFixed(0)}%）`;
    }
    claims.push(claim);
  }

  const supportedCount = claims.filter((claim) => claim.supported).length;
  const unsupportedClaims = claims.filter((claim) => !claim.supported);
  const rate = claims.length === 0 ? 1 : supportedCount / claims.length;

  return {
    claims,
    supportedCount,
    unsupportedCount: unsupportedClaims.length,
    rate,
    threshold,
    passed: claims.length === 0 ? true : rate >= threshold,
    unsupportedClaims,
  };
}
