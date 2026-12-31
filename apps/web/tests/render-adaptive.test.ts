import { describe, expect, it } from "vitest";
import {
  AdaptivePerformanceController,
  DEGRADATION_PRIORITY,
} from "../src/render/adaptive";
import { QUALITY_PRESETS } from "../src/render/presets";

function pushSustained(
  ctrl: AdaptivePerformanceController,
  fps: number,
  durationMs: number,
  stepMs = 100,
) {
  let last = null;
  const steps = Math.ceil(durationMs / stepMs);
  for (let i = 0; i < steps; i++) {
    const res = ctrl.recordSample(fps, stepMs);
    if (res) last = res;
  }
  return last;
}

describe("AdaptivePerformanceController", () => {
  it("does not drop layers when FPS stays at or above 40", () => {
    const ctrl = new AdaptivePerformanceController({
      minFps: 40,
      sustainMs: 2000,
    });
    ctrl.setBaseLayers(QUALITY_PRESETS.ultra.layers);
    const event = pushSustained(ctrl, 45, 5000);
    expect(event).toBeNull();
    expect(ctrl.getDisabledLayers()).toEqual([]);
  });

  it("does not drop before the full 2000ms dip duration", () => {
    const ctrl = new AdaptivePerformanceController({
      minFps: 40,
      sustainMs: 2000,
      windowSize: 6,
    });
    ctrl.setBaseLayers(QUALITY_PRESETS.ultra.layers);
    const event = pushSustained(ctrl, 25, 1900);
    expect(event).toBeNull();
    expect(ctrl.getDisabledLayers()).toEqual([]);
  });

  it("drops layers strictly in priority order after sustained dip and cooldown", () => {
    const ctrl = new AdaptivePerformanceController({
      minFps: 40,
      sustainMs: 2000,
      cooldownMs: 2000,
      windowSize: 5,
    });
    ctrl.setBaseLayers(QUALITY_PRESETS.ultra.layers);

    const drop1 = pushSustained(ctrl, 28, 2100);
    expect(drop1).not.toBeNull();
    expect(ctrl.getDisabledLayers()).toEqual([DEGRADATION_PRIORITY[0]]);

    // Still inside cooldown: should not drop immediately.
    const duringCooldown = pushSustained(ctrl, 28, 1000);
    expect(duringCooldown).toBeNull();
    expect(ctrl.getDisabledLayers()).toHaveLength(1);

    // Wait out remaining cooldown + next sustain window.
    const drop2 = pushSustained(ctrl, 28, 3200);
    expect(drop2).not.toBeNull();
    expect(ctrl.getDisabledLayers()).toEqual([
      DEGRADATION_PRIORITY[0],
      DEGRADATION_PRIORITY[1],
    ]);
  });

  it("respects pinned layers and skips layers already off in base preset", () => {
    const ctrl = new AdaptivePerformanceController({
      minFps: 40,
      sustainMs: 1000,
      cooldownMs: 0,
      windowSize: 4,
    });
    ctrl.setBaseLayers({
      ...QUALITY_PRESETS.high.layers,
      motionBlur: false, // already off
    });
    ctrl.setPinnedLayers(["reflections"]);

    const drop = pushSustained(ctrl, 20, 1200);
    expect(drop).not.toBeNull();
    // Skips motionBlur (disabled) and reflections (pinned), drops atmosphere first.
    expect(ctrl.getDisabledLayers()).toEqual(["atmosphere"]);
  });

  it("ignores massive delta spikes from hidden browser tabs", () => {
    const ctrl = new AdaptivePerformanceController({
      minFps: 40,
      sustainMs: 2000,
    });
    ctrl.setBaseLayers(QUALITY_PRESETS.ultra.layers);
    expect(ctrl.recordFrame(5000)).toBeNull();
    expect(ctrl.getSnapshot().lowFpsDurationMs).toBe(0);
    expect(ctrl.getDisabledLayers()).toEqual([]);
  });

  it("stops cleanly at floor and restores all layers on restoreAll()", () => {
    const ctrl = new AdaptivePerformanceController({
      minFps: 40,
      sustainMs: 200,
      cooldownMs: 0,
      windowSize: 4,
    });
    ctrl.setBaseLayers(QUALITY_PRESETS.ultra.layers);
    for (let i = 0; i < 20; i++) {
      pushSustained(ctrl, 15, 300);
    }
    expect(ctrl.isAtFloor()).toBe(true);
    expect(ctrl.getDisabledLayers()).toEqual([...DEGRADATION_PRIORITY]);

    const restored = ctrl.restoreAll();
    expect(restored.disabledLayers).toEqual([]);
    expect(ctrl.isAtFloor()).toBe(false);
  });

  it("recovers dropped layers when recovery is enabled and FPS stays high", () => {
    const ctrl = new AdaptivePerformanceController({
      minFps: 40,
      sustainMs: 500,
      cooldownMs: 0,
      windowSize: 4,
      allowRecovery: true,
      recoverFps: 55,
      recoverSustainMs: 1000,
    });
    ctrl.setBaseLayers(QUALITY_PRESETS.ultra.layers);
    pushSustained(ctrl, 25, 600);
    expect(ctrl.getDisabledLayers()).toEqual(["motionBlur"]);

    const recovered = pushSustained(ctrl, 60, 1500);
    expect(recovered).not.toBeNull();
    expect(ctrl.getDisabledLayers()).toEqual([]);
  });
});
