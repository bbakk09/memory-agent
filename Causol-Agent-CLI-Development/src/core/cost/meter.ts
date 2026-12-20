/**
 * Cost accounting. Every LLM call must go through `charge` so that the report
 * shown to the user adds up to the same number the meter holds — no call may
 * bypass it, otherwise the headline cost is a lie.
 */
import { costOf } from "./pricing.ts";
import type { CostSummary } from "../types.ts";

export type CostPurpose = "retrieval" | "generation" | "validation" | "memoryWrite";

export interface Charge {
  purpose: CostPurpose;
  model: string;
  inputTokens: number;
  outputTokens: number;
  usd: number;
}

export class CostMeter {
  private readonly charges: Charge[] = [];
  private readonly budgetUsd: number | undefined;
  readonly source: "mock" | "live" | "local";

  constructor(options: { source: "mock" | "live" | "local"; budgetUsd?: number }) {
    this.source = options.source;
    this.budgetUsd = options.budgetUsd;
  }

  charge(entry: Omit<Charge, "usd">): Charge {
    const usd = costOf(entry.model, {
      inputTokens: entry.inputTokens,
      outputTokens: entry.outputTokens,
    });
    const charge: Charge = { ...entry, usd };
    this.charges.push(charge);
    return charge;
  }

  total(): number {
    return this.charges.reduce((sum, c) => sum + c.usd, 0);
  }

  byPurpose(purpose: CostPurpose): number {
    return this.charges.filter((c) => c.purpose === purpose).reduce((sum, c) => sum + c.usd, 0);
  }

  tokens(): { input: number; output: number } {
    return this.charges.reduce(
      (acc, c) => ({
        input: acc.input + c.inputTokens,
        output: acc.output + c.outputTokens,
      }),
      { input: 0, output: 0 },
    );
  }

  remainingBudgetUsd(): number | undefined {
    if (this.budgetUsd === undefined) return undefined;
    return this.budgetUsd - this.total();
  }

  overBudget(): boolean {
    const remaining = this.remainingBudgetUsd();
    return remaining !== undefined && remaining <= 0;
  }

  summary(): CostSummary {
    const summary: CostSummary = {
      retrievalUsd: this.byPurpose("retrieval"),
      generationUsd: this.byPurpose("generation"),
      validationUsd: this.byPurpose("validation"),
      memoryWriteUsd: this.byPurpose("memoryWrite"),
      totalUsd: this.total(),
      tokens: this.tokens(),
      source: this.source,
    };
    if (this.budgetUsd !== undefined) summary.budgetUsd = this.budgetUsd;
    return summary;
  }
}
