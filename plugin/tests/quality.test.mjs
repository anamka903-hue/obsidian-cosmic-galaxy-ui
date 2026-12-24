import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  QUALITY_PRESETS,
  resolveEffectiveQuality,
  AutoFpsMonitor,
} from '../src/galaxy/quality.ts';

describe('QUALITY_PRESETS & resolveEffectiveQuality', () => {
  it('disables bloom and caps pixel ratio in low mode', () => {
    assert.equal(QUALITY_PRESETS.low.bloomEnabled, false);
    assert.equal(QUALITY_PRESETS.low.bloomStrength, 0);
    assert.equal(QUALITY_PRESETS.low.maxPixelRatio, 1.25);

    assert.equal(QUALITY_PRESETS.medium.bloomEnabled, true);
    assert.equal(QUALITY_PRESETS.medium.maxPixelRatio, 2);
    assert.equal(QUALITY_PRESETS.high.bloomEnabled, true);
    assert.equal(QUALITY_PRESETS.high.maxPixelRatio, 2);

    assert.ok(QUALITY_PRESETS.low.armsPerGalaxy < QUALITY_PRESETS.medium.armsPerGalaxy);
    assert.ok(QUALITY_PRESETS.medium.armsPerGalaxy < QUALITY_PRESETS.high.armsPerGalaxy);
  });

  it('resolves explicit quality modes and auto fallback', () => {
    assert.equal(resolveEffectiveQuality('low', 'high'), 'low');
    assert.equal(resolveEffectiveQuality('medium', 'high'), 'medium');
    assert.equal(resolveEffectiveQuality('high', 'low'), 'high');
    assert.equal(resolveEffectiveQuality('auto', 'medium'), 'medium');
    assert.equal(resolveEffectiveQuality(undefined, 'low'), 'low');
    assert.equal(resolveEffectiveQuality('auto'), 'high');
  });
});

describe('AutoFpsMonitor', () => {
  it('ignores invalid or paused frame deltas without advancing warmup', () => {
    const monitor = new AutoFpsMonitor();
    assert.equal(monitor.getEffectiveQuality(), 'high');
    assert.equal(monitor.getRollingFps(), 60);

    for (const bad of [0, -0.016, Number.NaN, Number.POSITIVE_INFINITY, 0.26, 1.5]) {
      assert.equal(monitor.recordFrame(bad), null);
    }

    // Warmup of 3.0s should still block immediate downgrade
    for (let i = 0; i < 50; i++) {
      assert.equal(monitor.recordFrame(0.05), null); // 2.5s total < 3.0s warmup
    }
    assert.equal(monitor.getEffectiveQuality(), 'high');
  });

  it('ignores a single slow-frame spike among healthy 60 FPS frames', () => {
    const monitor = new AutoFpsMonitor();

    // Pass 3.0s warmup with 60 FPS frames
    for (let i = 0; i < 200; i++) {
      assert.equal(monitor.recordFrame(1 / 60), null);
    }

    // Single 10 FPS spike followed by healthy 60 FPS frames
    assert.equal(monitor.recordFrame(0.1), null);
    for (let i = 0; i < 180; i++) {
      assert.equal(monitor.recordFrame(1 / 60), null);
    }
    assert.equal(monitor.getEffectiveQuality(), 'high');
  });

  it('steps down high -> medium -> low on sustained < 28 FPS respecting cooldown, and resets to high', () => {
    const monitor = new AutoFpsMonitor();

    // 3.0s warmup (60 * 0.05 = 3.0s)
    for (let i = 0; i < 60; i++) {
      assert.equal(monitor.recordFrame(0.05), null);
    }
    assert.equal(monitor.getEffectiveQuality(), 'high');

    // Sustained 20 FPS (0.05s/frame) for 2.0s (40 frames) -> downgrades to medium
    let transition = null;
    for (let i = 0; i < 45; i++) {
      const res = monitor.recordFrame(0.05);
      if (res) {
        transition = res;
        break;
      }
    }
    assert.equal(transition, 'medium');
    assert.equal(monitor.getEffectiveQuality(), 'medium');

    // Cooldown (3.0s) blocks immediate second downgrade during first 2.5s
    for (let i = 0; i < 50; i++) {
      assert.equal(monitor.recordFrame(0.05), null);
    }
    assert.equal(monitor.getEffectiveQuality(), 'medium');

    // Finish cooldown + 2.0s sustained < 28 FPS -> downgrades to low
    transition = null;
    for (let i = 0; i < 60; i++) {
      const res = monitor.recordFrame(0.05);
      if (res) {
        transition = res;
        break;
      }
    }
    assert.equal(transition, 'low');
    assert.equal(monitor.getEffectiveQuality(), 'low');

    // At low, further slow frames return null
    for (let i = 0; i < 120; i++) {
      assert.equal(monitor.recordFrame(0.05), null);
    }
    assert.equal(monitor.getEffectiveQuality(), 'low');

    // Reset returns to high with fresh warmup
    monitor.reset();
    assert.equal(monitor.getEffectiveQuality(), 'high');
    assert.equal(monitor.getRollingFps(), 60);
    for (let i = 0; i < 40; i++) {
      assert.equal(monitor.recordFrame(0.05), null);
    }
    assert.equal(monitor.getEffectiveQuality(), 'high');
  });
});
