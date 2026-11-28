/**
 * GP-02: Handheld lantern behavior — intensity curve, flicker, rain response,
 * warm pool radius, geometry anti-clipping pull-in, and audio cue hooks.
 *
 * Framework-agnostic and allocation-free in `update()`.
 * Palette reference from `concept.md`: lantern amber `#FFD9A0`.
 */

import {
  addScaled,
  clamp01,
  copy,
  damp,
  directionFromYaw,
  lerp,
  normalize,
  rightFromYaw,
  vec3,
  type Vec3,
} from "./math.js";

/** Lantern amber `#FFD9A0` from `concept.md`. */
export const LANTERN_COLOR_HEX = 0xffd9a0;
export const LANTERN_COLOR_RGB = Object.freeze({ r: 1, g: 217 / 255, b: 160 / 255 });

export interface LanternCollisionProbe {
  /**
   * Casts a ray/sphere probe from `origin` along unit `direction` up to `maxDistance`.
   * Return `{ hit: true, distance }` when world geometry blocks the lantern.
   */
  probe(origin: Vec3, direction: Vec3, maxDistance: number): { hit: boolean; distance: number } | null;
}

export interface LanternConfig {
  /** Base point-light intensity at 3/3 charges and 0 idle dim. */
  baseIntensity: number;
  /** Minimum intensity multiplier when idle-dimmed to `maxIdleDim`. */
  minIdleIntensityMultiplier: number;
  /** Intensity multiplier when all 3 charges are lost (barely glowing ember). */
  extinguishedIntensityMultiplier: number;
  /** Smoothing rate (1/s) for intensity transitions. */
  intensityDampLambda: number;
  /** Base warm pool radius in meters at full intensity. */
  basePoolRadius: number;
  /** Minimum warm pool radius in meters at lowest intensity. */
  minPoolRadius: number;
  /** Base flicker amplitude (fraction of intensity). */
  baseFlickerAmplitude: number;
  /** Extra flicker amplitude added by wind and rain exposure. */
  weatherFlickerAmplitude: number;
  /** Extra flicker amplitude when at 1 charge. */
  lowChargeFlickerBoost: number;
  /** Primary flicker frequency in Hz. */
  flickerFrequencyHz: number;
  /** Intensity dip fraction under full exposed rain. */
  rainIntensityDip: number;
  /** Handheld offset from anchor in character-local space (right, up, forward) in meters. */
  handOffsetRight: number;
  handOffsetUp: number;
  handOffsetForward: number;
  /** Minimum clearance from hit geometry so the lantern light never clips inside walls. */
  clipMargin: number;
  /** Smoothing rate (1/s) for pull-in / recovery when avoiding geometry. */
  clipDampLambda: number;
  /** Cooldown (seconds) between rain-sizzle audio cues. */
  rainCueCooldownSeconds: number;
  /** Cooldown (seconds) between wind/rain gust flicker audio cues. */
  gustCueCooldownSeconds: number;
  /** Flicker magnitude threshold that fires a `lantern_flicker_gust` audio cue. */
  gustCueThreshold: number;
}

export const DEFAULT_LANTERN_CONFIG: Readonly<LanternConfig> = Object.freeze({
  baseIntensity: 2.6,
  minIdleIntensityMultiplier: 0.32,
  extinguishedIntensityMultiplier: 0.08,
  intensityDampLambda: 6.5,
  basePoolRadius: 6.5,
  minPoolRadius: 2.4,
  baseFlickerAmplitude: 0.04,
  weatherFlickerAmplitude: 0.14,
  lowChargeFlickerBoost: 0.08,
  flickerFrequencyHz: 7.5,
  rainIntensityDip: 0.12,
  handOffsetRight: 0.32,
  handOffsetUp: 0.05,
  handOffsetForward: 0.42,
  clipMargin: 0.16,
  clipDampLambda: 18,
  rainCueCooldownSeconds: 2.5,
  gustCueCooldownSeconds: 1.8,
  gustCueThreshold: 0.14,
});

export interface LanternUpdateInput {
  /** Anchor position in world space (e.g. courier chest/shoulder). */
  anchorPosition: Vec3;
  /** Courier yaw in radians (0 faces +Z). */
  yaw: number;
  /** Remaining light charges from GP-01. */
  charges: number;
  maxCharges: number;
  /** Idle dim pressure in [0, 1] from GP-01. */
  idleDim: number;
  /** Rain intensity in [0, 1]. */
  rainIntensity: number;
  /** Wind strength in [0, 1+]. */
  windStrength: number;
  /** True when the courier is under cover (e.g. stairwell overhang). */
  isSheltered?: boolean;
  /** True when the lantern has been delivered to the tower. */
  isDelivered?: boolean;
}

export type LanternAudioCue =
  | { type: "lantern_ignite" }
  | { type: "lantern_low_charge"; charges: number }
  | { type: "lantern_extinguish" }
  | { type: "lantern_rain_sizzle"; exposure: number }
  | { type: "lantern_flicker_gust"; strength: number }
  | { type: "lantern_delivered" };

export interface LanternStateSnapshot {
  worldPosition: Vec3;
  intensity: number;
  targetIntensity: number;
  poolRadius: number;
  flicker: number;
  rainExposure: number;
  clipped: boolean;
  colorHex: number;
}

/**
 * Pure non-linear charge-to-intensity curve in [extinguishedMultiplier, 1].
 * Keeps 3 -> 1.0, 2 -> 0.72, 1 -> 0.42, 0 -> extinguishedMultiplier so each
 * lost charge is immediately legible on screen.
 */
export function evaluateChargeIntensityCurve(
  charges: number,
  maxCharges: number,
  extinguishedMultiplier: number,
): number {
  if (maxCharges <= 0 || charges <= 0) return extinguishedMultiplier;
  const ratio = clamp01(charges / maxCharges);
  const curved = Math.pow(ratio, 0.85);
  return lerp(extinguishedMultiplier, 1, curved);
}

export class LanternController {
  readonly config: LanternConfig;
  readonly worldPosition: Vec3;

  intensity: number;
  targetIntensity: number;
  poolRadius: number;
  flicker = 0;
  rainExposure = 0;
  clipped = false;

  private elapsed = 0;
  private clipDistanceScale = 1;
  private lastCharges: number | null = null;
  private wasDelivered = false;
  private rainCueTimer = 0;
  private gustCueTimer = 0;

  private readonly probe?: LanternCollisionProbe;
  private readonly onAudioCue?: (cue: LanternAudioCue) => void;

  // Scratch vectors to keep `update()` allocation-free.
  private readonly forward = vec3();
  private readonly right = vec3();
  private readonly desiredOffset = vec3();
  private readonly probeDir = vec3();

  constructor(
    config: Partial<LanternConfig> = {},
    probe?: LanternCollisionProbe,
    onAudioCue?: (cue: LanternAudioCue) => void,
  ) {
    this.config = { ...DEFAULT_LANTERN_CONFIG, ...config };
    this.probe = probe;
    this.onAudioCue = onAudioCue;
    this.worldPosition = vec3();
    this.intensity = this.config.baseIntensity;
    this.targetIntensity = this.config.baseIntensity;
    this.poolRadius = this.config.basePoolRadius;
  }

  reset(charges = 3, maxCharges = 3): void {
    this.elapsed = 0;
    this.clipDistanceScale = 1;
    this.clipped = false;
    this.rainCueTimer = 0;
    this.gustCueTimer = 0;
    this.wasDelivered = false;
    this.lastCharges = charges;
    const curve = evaluateChargeIntensityCurve(
      charges,
      maxCharges,
      this.config.extinguishedIntensityMultiplier,
    );
    this.targetIntensity = this.config.baseIntensity * curve;
    this.intensity = this.targetIntensity;
    this.poolRadius = lerp(this.config.minPoolRadius, this.config.basePoolRadius, curve);
    this.flicker = 0;
    this.rainExposure = 0;
    this.onAudioCue?.({ type: "lantern_ignite" });
  }

  update(dt: number, input: LanternUpdateInput): void {
    if (dt <= 0) return;
    const c = this.config;

    this.elapsed += dt;
    this.rainCueTimer = Math.max(0, this.rainCueTimer - dt);
    this.gustCueTimer = Math.max(0, this.gustCueTimer - dt);

    // 1. Charge & delivery audio transitions.
    if (this.lastCharges === null) {
      this.lastCharges = input.charges;
      if (input.charges > 0) {
        this.onAudioCue?.({ type: "lantern_ignite" });
      }
    } else if (input.charges < this.lastCharges) {
      if (input.charges <= 0) {
        this.onAudioCue?.({ type: "lantern_extinguish" });
      } else if (input.charges === 1) {
        this.onAudioCue?.({ type: "lantern_low_charge", charges: input.charges });
      }
    }
    this.lastCharges = input.charges;

    if (input.isDelivered && !this.wasDelivered) {
      this.wasDelivered = true;
      this.onAudioCue?.({ type: "lantern_delivered" });
    } else if (!input.isDelivered) {
      this.wasDelivered = false;
    }

    // 2. Rain exposure.
    const sheltered = input.isSheltered === true;
    this.rainExposure = sheltered ? 0 : clamp01(input.rainIntensity);
    if (this.rainExposure > 0.2 && input.charges > 0 && this.rainCueTimer <= 0) {
      this.rainCueTimer = c.rainCueCooldownSeconds;
      this.onAudioCue?.({ type: "lantern_rain_sizzle", exposure: this.rainExposure });
    }

    // 3. Intensity curve (charges * idle dim * rain dip).
    const chargeCurve = evaluateChargeIntensityCurve(
      input.charges,
      input.maxCharges,
      c.extinguishedIntensityMultiplier,
    );
    const idleMult = lerp(1, c.minIdleIntensityMultiplier, clamp01(input.idleDim));
    const rainMult = 1 - this.rainExposure * c.rainIntensityDip;
    const deliveryMult = input.isDelivered ? 1.25 : 1;

    this.targetIntensity = c.baseIntensity * chargeCurve * idleMult * rainMult * deliveryMult;
    const smoothedBase = damp(this.intensity, this.targetIntensity, c.intensityDampLambda, dt);

    // 4. Multi-harmonic deterministic flicker.
    const wind = Math.max(0, input.windStrength);
    const lowChargeFactor = input.charges === 1 ? 1 : 0;
    const flickerAmp =
      input.charges <= 0
        ? 0.02
        : c.baseFlickerAmplitude +
          c.weatherFlickerAmplitude * clamp01(0.5 * this.rainExposure + 0.5 * wind) +
          c.lowChargeFlickerBoost * lowChargeFactor;

    const w = this.elapsed * c.flickerFrequencyHz * Math.PI * 2;
    const wave =
      0.55 * Math.sin(w) + 0.3 * Math.sin(w * 2.37 + 1.1) + 0.15 * Math.sin(w * 4.13 + 2.7);
    this.flicker = wave * flickerAmp;

    if (Math.abs(this.flicker) >= c.gustCueThreshold && this.gustCueTimer <= 0 && input.charges > 0) {
      this.gustCueTimer = c.gustCueCooldownSeconds;
      this.onAudioCue?.({ type: "lantern_flicker_gust", strength: Math.abs(this.flicker) });
    }

    this.intensity = Math.max(0.05, smoothedBase * (1 + this.flicker));

    // 5. Warm pool radius tracks normalized intensity legibly.
    const normalized = clamp01(this.intensity / c.baseIntensity);
    this.poolRadius = lerp(c.minPoolRadius, c.basePoolRadius, normalized);

    // 6. Handheld world position with geometry anti-clipping pull-in.
    directionFromYaw(this.forward, input.yaw);
    rightFromYaw(this.right, input.yaw);

    this.desiredOffset.x =
      this.right.x * c.handOffsetRight + this.forward.x * c.handOffsetForward;
    this.desiredOffset.y = c.handOffsetUp;
    this.desiredOffset.z =
      this.right.z * c.handOffsetRight + this.forward.z * c.handOffsetForward;

    copy(this.probeDir, this.desiredOffset);
    const desiredDist = normalize(this.probeDir, this.probeDir);

    let targetScale = 1;
    this.clipped = false;
    if (this.probe && desiredDist > 1e-4) {
      const hit = this.probe.probe(input.anchorPosition, this.probeDir, desiredDist);
      if (hit && hit.hit) {
        const safeDist = Math.max(0, hit.distance - c.clipMargin);
        targetScale = clamp01(safeDist / desiredDist);
        this.clipped = true;
      }
    }

    this.clipDistanceScale = damp(this.clipDistanceScale, targetScale, c.clipDampLambda, dt);
    copy(this.worldPosition, input.anchorPosition);
    addScaled(this.worldPosition, this.worldPosition, this.desiredOffset, this.clipDistanceScale);
  }

  getSnapshot(): LanternStateSnapshot {
    return {
      worldPosition: { ...this.worldPosition },
      intensity: this.intensity,
      targetIntensity: this.targetIntensity,
      poolRadius: this.poolRadius,
      flicker: this.flicker,
      rainExposure: this.rainExposure,
      clipped: this.clipped,
      colorHex: LANTERN_COLOR_HEX,
    };
  }
}
