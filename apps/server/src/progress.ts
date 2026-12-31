import { quality, type Detail, type Stage } from "../../../packages/shared/src";

const fraction: Record<Stage, number> = {
  planning: 0,
  "retrieving references": 0.03,
  layout: 0.06,
  building: 0.13,
  blockout: 0.14,
  checking: 0.31,
  proportions: 0.39,
  detailing: 0.48,
  "pass dropped": 0.54,
  finishing: 0.7,
  "close-up": 0.8,
  "reviewing preview": 0.88,
  refining: 0.61,
  done: 1,
  failed: 0,
};
export type Estimate = { percent: number; etaSeconds: number };
// Separate warm-up estimates by detail and workflow. Learn the remaining duration
// after each stage from completed runs only, without persisting prompts or owners.
const averages = new Map<string, number>();
export class RunClock {
  private history = new Map<Stage, number>();
  private stage: Stage = "planning";
  private start: number;
  private last = 0;
  private base = 0;
  private remaining = 1;
  private key: string;
  constructor(
    private detail: Detail,
    edit: boolean,
    now = Date.now(),
  ) {
    this.key = detail + (edit ? "/edit/" : "/new/");
    this.start = now;
    this.enter("planning", now);
  }
  enter(stage: Stage, now = Date.now()) {
    const first = this.history.size === 0;
    const old = first ? 0 : this.sample(now).percent;
    if (stage === "done") {
      for (const [name, time] of this.history) {
        const key = this.key + name,
          actual = Math.max(250, now - time);
        averages.set(key, (averages.get(key) ?? actual) * 0.75 + actual * 0.25);
      }
      return { percent: 100, etaSeconds: 0 };
    }
    this.stage = stage;
    this.start = now;
    if (!this.history.has(stage)) this.history.set(stage, now);
    const total =
      averages.get(this.key + "planning") ??
      quality[this.detail].seconds * 1000;
    this.remaining =
      averages.get(this.key + stage) ?? total * (1 - fraction[stage]);
    const estimate = 100 * (1 - this.remaining / total);
    this.base = Math.max(old, Math.min(94, estimate));
    return this.sample(now);
  }
  sample(now = Date.now()) {
    const elapsed = Math.max(0, now - this.start);
    const next = Math.min(
      98,
      this.base + (98 - this.base) * (1 - Math.exp(-elapsed / this.remaining)),
    );
    this.last = Math.max(this.last, Math.round(next));
    return {
      percent: this.last,
      etaSeconds: Math.max(1, Math.ceil((this.remaining - elapsed) / 1000)),
    };
  }
}
