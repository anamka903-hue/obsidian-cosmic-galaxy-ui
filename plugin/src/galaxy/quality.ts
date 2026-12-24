import type { EffectiveQuality, QualityMode } from '../types';

export type { EffectiveQuality, QualityMode };

export interface QualityConfig {
  bulgePerGalaxy: number;
  armsPerGalaxy: number;
  hiiPerGalaxy: number;
  dustPerGalaxy: number;
  webParticles: number;
  bloomEnabled: boolean;
  bloomStrength: number;
  bloomRadius: number;
  bloomThreshold: number;
  maxPixelRatio: number;
}

export const QUALITY_PRESETS: Record<EffectiveQuality, QualityConfig> = {
  low: {
    bulgePerGalaxy: 2000,
    armsPerGalaxy: 5200,
    hiiPerGalaxy: 340,
    dustPerGalaxy: 850,
    webParticles: 16000,
    bloomEnabled: false,
    bloomStrength: 0,
    bloomRadius: 0,
    bloomThreshold: 1.05,
    maxPixelRatio: 1.25,
  },
  medium: {
    bulgePerGalaxy: 3400,
    armsPerGalaxy: 9000,
    hiiPerGalaxy: 600,
    dustPerGalaxy: 1400,
    webParticles: 26000,
    bloomEnabled: true,
    bloomStrength: 0.56,
    bloomRadius: 0.48,
    bloomThreshold: 1.04,
    maxPixelRatio: 2,
  },
  high: {
    bulgePerGalaxy: 5200,
    armsPerGalaxy: 14000,
    hiiPerGalaxy: 900,
    dustPerGalaxy: 2200,
    webParticles: 38000,
    bloomEnabled: true,
    bloomStrength: 0.62,
    bloomRadius: 0.52,
    bloomThreshold: 1.02,
    maxPixelRatio: 2,
  },
};

export function resolveEffectiveQuality(
  mode: QualityMode | string | undefined,
  autoCurrent: EffectiveQuality = 'high',
): EffectiveQuality {
  if (mode === 'low' || mode === 'medium' || mode === 'high') {
    return mode;
  }
  return autoCurrent;
}

export interface AutoFpsMonitorOptions {
  windowSize?: number;
  minFps?: number;
  sustainedSec?: number;
  cooldownSec?: number;
  initialQuality?: EffectiveQuality;
}

export class AutoFpsMonitor {
  private readonly windowSize: number;
  private readonly minFps: number;
  private readonly sustainedSec: number;
  private readonly cooldownSec: number;

  private effectiveQuality: EffectiveQuality;
  private cooldownRemaining: number;
  private lowFpsAccumSec = 0;
  private frameDeltas: number[] = [];
  private deltaSum = 0;

  constructor(options?: AutoFpsMonitorOptions) {
    this.windowSize = Math.max(5, options?.windowSize ?? 45);
    this.minFps = options?.minFps ?? 28;
    this.sustainedSec = options?.sustainedSec ?? 2.0;
    this.cooldownSec = options?.cooldownSec ?? 3.0;
    this.effectiveQuality = options?.initialQuality ?? 'high';
    this.cooldownRemaining = this.cooldownSec;
  }

  public getEffectiveQuality(): EffectiveQuality {
    return this.effectiveQuality;
  }

  public getRollingFps(): number {
    if (this.frameDeltas.length === 0 || this.deltaSum <= 0) {
      return 60;
    }
    return this.frameDeltas.length / this.deltaSum;
  }

  public reset(initialQuality: EffectiveQuality = 'high'): void {
    this.effectiveQuality = initialQuality;
    this.cooldownRemaining = this.cooldownSec;
    this.lowFpsAccumSec = 0;
    this.frameDeltas = [];
    this.deltaSum = 0;
  }

  public recordFrame(deltaSec: number): EffectiveQuality | null {
    if (!Number.isFinite(deltaSec) || deltaSec <= 0 || deltaSec > 0.25) {
      return null;
    }
    if (this.effectiveQuality === 'low') {
      return null;
    }
    if (this.cooldownRemaining > 0) {
      this.cooldownRemaining = Math.max(0, this.cooldownRemaining - deltaSec);
      return null;
    }

    this.frameDeltas.push(deltaSec);
    this.deltaSum += deltaSec;
    if (this.frameDeltas.length > this.windowSize) {
      const removed = this.frameDeltas.shift()!;
      this.deltaSum -= removed;
    }

    const rollingFps = this.getRollingFps();
    if (rollingFps < this.minFps) {
      this.lowFpsAccumSec += deltaSec;
      if (this.lowFpsAccumSec >= this.sustainedSec) {
        const next: EffectiveQuality = this.effectiveQuality === 'high' ? 'medium' : 'low';
        this.effectiveQuality = next;
        this.cooldownRemaining = this.cooldownSec;
        this.lowFpsAccumSec = 0;
        this.frameDeltas = [];
        this.deltaSum = 0;
        return next;
      }
    } else {
      this.lowFpsAccumSec = 0;
    }

    return null;
  }
}
