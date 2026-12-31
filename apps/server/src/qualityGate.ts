import { hasTemplate } from "../../../packages/engine/src/templates/directives";
import type { Model } from "./models";

export interface TemplateBaseline {
  templateId: string;
  tris: number;
  parts: number;
  requireDirective?: boolean;
}

export interface QualityVerdict {
  ok: boolean;
  reasons: string[];
}

const BAD_FINDING_RE =
  /\b(?:z[- ]?fight|coplanar|degenerate|zero[- ]volume|empty\s+mesh|self[- ]intersect|nan\s+vert)/i;

/**
 * Quality gate that rejects degenerate, flat-slab, z-fighting, or under-detailed
 * outputs (including LLM scripts that ignore or severely underperform a matched template).
 */
export function assessModelQuality(
  model: Model,
  baseline?: TemplateBaseline | null,
): QualityVerdict {
  const reasons: string[] = [];
  const { tris, parts, size } = model.stats;

  // 1. Degenerate geometry checks
  if (!Number.isFinite(tris) || tris < 24) {
    reasons.push(`Degenerate mesh: triangle count (${tris}) is too low.`);
  }
  if (!Number.isFinite(parts) || parts < 1) {
    reasons.push("Degenerate scene: no named solid parts produced.");
  }
  if (size.some((s) => !Number.isFinite(s) || s <= 1e-4)) {
    reasons.push(
      `Degenerate bounding box: near-zero extent [${size.map((v) => +v.toFixed(4)).join(", ")}].`,
    );
  } else if (model.metadata.kind !== "landscape") {
    const maxDim = Math.max(...size);
    const minDim = Math.min(...size);
    if (minDim > 0 && maxDim / minDim > 180) {
      reasons.push(
        `Degenerate flat slab: extreme aspect ratio (${Math.round(maxDim / minDim)}:1).`,
      );
    }
  }

  // 2. Z-fighting / coplanar / degenerate findings check (ignore whitelisted bundled_* scans)
  const inspectedParts = model.metadata.inspection?.parts ?? {};
  const hasBundled = Object.keys(inspectedParts).some((n) =>
    n.startsWith("bundled_"),
  );
  for (const finding of model.findings) {
    if (hasBundled && /bundled_/i.test(finding)) continue;
    if (BAD_FINDING_RE.test(finding)) {
      reasons.push("Geometry lint issue: " + finding);
    }
  }

  // Detect duplicate/coplanar non-bundled slab parts (classic z-fighting failure mode)
  const nonBundled = Object.entries(inspectedParts).filter(
    ([name]) => !name.startsWith("bundled_"),
  );
  let coplanarSlabs = 0;
  for (let i = 0; i < nonBundled.length; i++) {
    const [, a] = nonBundled[i];
    if (a.non_manifold_edges > 0 && !a.watertight) {
      coplanarSlabs++;
    }
    for (let j = i + 1; j < nonBundled.length; j++) {
      const [, b] = nonBundled[j];
      const sameSize =
        Math.abs(a.size[0] - b.size[0]) <= Math.max(1e-4, 0.005 * a.size[0]) &&
        Math.abs(a.size[1] - b.size[1]) <= Math.max(1e-4, 0.005 * a.size[1]) &&
        Math.abs(a.size[2] - b.size[2]) <= Math.max(1e-4, 0.005 * a.size[2]);
      const sameVol =
        a.volume > 0 &&
        b.volume > 0 &&
        Math.abs(a.volume - b.volume) <= 0.005 * a.volume;
      if (sameSize && sameVol && a.faces === b.faces && a.faces <= 24) {
        coplanarSlabs++;
      }
    }
  }
  if (coplanarSlabs >= 2 && !hasTemplate(model.script)) {
    reasons.push(
      "Likely z-fighting or coplanar overlapping slab geometry detected.",
    );
  }

  // 3. Template triangle and part count floor
  if (baseline) {
    if (baseline.requireDirective !== false && !hasTemplate(model.script)) {
      reasons.push(
        `Output omitted the matched template ${baseline.templateId}().`,
      );
    }
    const minTris = Math.max(24, Math.floor(baseline.tris * 0.35));
    if (tris < minTris) {
      reasons.push(
        `Triangle count (${tris}) is far below the ${baseline.templateId}() template baseline (${baseline.tris}).`,
      );
    }
    const minParts =
      baseline.parts >= 3 ? Math.max(2, Math.floor(baseline.parts * 0.35)) : 1;
    if (parts < minParts) {
      reasons.push(
        `Part count (${parts}) is far below the ${baseline.templateId}() template baseline (${baseline.parts}).`,
      );
    }
  }

  return { ok: reasons.length === 0, reasons };
}
