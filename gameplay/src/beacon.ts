/**
 * GP-01: Blue Hour beacon loop, light charges, idle dimming, checkpoints, and win/lose states.
 *
 * Framework-agnostic and allocation-free in `update()`: reuses internal vectors and
 * reports state transitions via an optional callback.
 */

import { clamp, clamp01, distanceSq, lerp, vec3, type Vec3 } from "./math.js";

export type RoutePhase = "ready" | "running" | "won" | "lost";

export interface BeaconDef {
  id: string;
  position: Vec3;
  /** Interaction / collection radius in meters. */
  radius?: number;
  /** Optional checkpoint ID unlocked when this beacon is collected. */
  checkpointId?: string;
  /** 0-based sequence index when `requireOrder` is true. */
  order?: number;
}

export interface CheckpointDef {
  id: string;
  position: Vec3;
  yaw?: number;
}

export interface TowerDef {
  position: Vec3;
  radius?: number;
}

export interface BeaconState {
  id: string;
  position: Vec3;
  radius: number;
  checkpointId: string | null;
  order: number;
  collected: boolean;
}

export interface BeaconLoopConfig {
  /** Starting and maximum number of light charges. */
  maxCharges: number;
  /** Default beacon interaction radius (m) when not overridden per beacon. */
  defaultBeaconRadius: number;
  /** Default tower delivery radius (m). */
  defaultTowerRadius: number;
  /** Require beacons to be collected in ascending `order`. */
  requireOrder: boolean;
  /** Collect beacons automatically on entering radius instead of requiring `E`. */
  autoCollectBeacons: boolean;
  /** Horizontal speed (m/s) below which the courier counts as standing still. */
  idleSpeedThreshold: number;
  /** Seconds of standing still before the lantern begins dimming. */
  idleGraceSeconds: number;
  /** Rate (per second) at which `idleDim` rises after `idleGraceSeconds`. */
  idleDimRate: number;
  /** Rate (per second) at which `idleDim` recovers while moving. */
  idleRecoveryRate: number;
  /** Maximum idle dim amount in [0, 1). Never reaches 1 so idle dimming is pressure, not a hard timer. */
  maxIdleDim: number;
  /** World Y below which a fall-to-street reset is triggered automatically. */
  fallYThreshold: number;
  /** Amount of `idleDim` cleared when a beacon is collected (0..1). */
  beaconDimRelief: number;
}

export const DEFAULT_BEACON_LOOP_CONFIG: Readonly<BeaconLoopConfig> = Object.freeze({
  maxCharges: 3,
  defaultBeaconRadius: 2.2,
  defaultTowerRadius: 3.0,
  requireOrder: true,
  autoCollectBeacons: false,
  idleSpeedThreshold: 0.25,
  idleGraceSeconds: 3.0,
  idleDimRate: 0.12,
  idleRecoveryRate: 0.9,
  maxIdleDim: 0.65,
  fallYThreshold: -12,
  beaconDimRelief: 1.0,
});

export interface BeaconLoopInput {
  playerPosition: Vec3;
  horizontalSpeed: number;
  grounded: boolean;
  /** True on the frame the player presses `E` (collect beacon / deliver lantern). */
  interactPressed: boolean;
  /** True on the frame the player presses `R` (reset to last checkpoint). */
  resetPressed?: boolean;
}

export type BeaconLoopEvent =
  | { type: "route_started" }
  | { type: "beacon_collected"; beaconId: string; collectedCount: number; totalBeacons: number }
  | { type: "checkpoint_activated"; checkpointId: string }
  | { type: "fall_reset"; checkpointId: string; chargesRemaining: number }
  | { type: "manual_reset"; checkpointId: string; chargesRemaining: number }
  | { type: "idle_dim_started" }
  | { type: "idle_dim_recovered" }
  | { type: "tower_delivered"; endCard: EndCardData }
  | { type: "route_lost"; routeTime: number; falls: number; resets: number }
  | { type: "route_restarted" };

export interface EndCardData {
  routeTime: number;
  chargesRemaining: number;
  maxCharges: number;
  beaconsCollected: number;
  totalBeacons: number;
  falls: number;
  resets: number;
}

export interface BeaconInteractionPrompt {
  kind: "beacon" | "tower";
  targetId: string;
  canInteract: boolean;
  reason?: "wrong_order" | "beacons_remaining";
}

export interface BeaconLoopSnapshot {
  phase: RoutePhase;
  routeTime: number;
  charges: number;
  maxCharges: number;
  beaconsCollected: number;
  totalBeacons: number;
  activeCheckpointId: string;
  idleTime: number;
  idleDim: number;
  towerLit: boolean;
  falls: number;
  resets: number;
  prompt: BeaconInteractionPrompt | null;
}

export interface RouteDefinition {
  beacons: BeaconDef[];
  checkpoints: CheckpointDef[];
  tower: TowerDef;
  initialCheckpointId?: string;
}

export class BeaconLoop {
  readonly config: BeaconLoopConfig;
  readonly beacons: BeaconState[];
  readonly checkpoints: ReadonlyMap<string, CheckpointDef>;
  readonly towerPosition: Vec3;
  readonly towerRadius: number;

  phase: RoutePhase = "ready";
  routeTime = 0;
  charges: number;
  activeCheckpointId: string;
  idleTime = 0;
  /** Normalized idle dim pressure in [0, maxIdleDim]. */
  idleDim = 0;
  towerLit = false;
  falls = 0;
  resets = 0;
  lastPrompt: BeaconInteractionPrompt | null = null;

  private readonly initialCheckpointId: string;
  private wasDimming = false;
  private readonly onEvent?: (event: BeaconLoopEvent) => void;
  private readonly respawnPos = vec3();

  constructor(
    route: RouteDefinition,
    config: Partial<BeaconLoopConfig> = {},
    onEvent?: (event: BeaconLoopEvent) => void,
  ) {
    if (route.checkpoints.length === 0) {
      throw new Error("BeaconLoop requires at least one checkpoint.");
    }

    this.config = { ...DEFAULT_BEACON_LOOP_CONFIG, ...config };
    this.charges = this.config.maxCharges;
    this.onEvent = onEvent;

    const cpMap = new Map<string, CheckpointDef>();
    for (const cp of route.checkpoints) {
      cpMap.set(cp.id, {
        id: cp.id,
        position: { ...cp.position },
        yaw: cp.yaw ?? 0,
      });
    }
    this.checkpoints = cpMap;

    const firstCp = route.checkpoints[0]!;
    this.initialCheckpointId =
      route.initialCheckpointId && cpMap.has(route.initialCheckpointId)
        ? route.initialCheckpointId
        : firstCp.id;
    this.activeCheckpointId = this.initialCheckpointId;

    this.beacons = route.beacons.map((b, index) => ({
      id: b.id,
      position: { ...b.position },
      radius: b.radius ?? this.config.defaultBeaconRadius,
      checkpointId: b.checkpointId ?? null,
      order: b.order ?? index,
      collected: false,
    }));
    this.beacons.sort((a, b) => a.order - b.order);

    this.towerPosition = { ...route.tower.position };
    this.towerRadius = route.tower.radius ?? this.config.defaultTowerRadius;
  }

  get totalBeacons(): number {
    return this.beacons.length;
  }

  get beaconsCollected(): number {
    let count = 0;
    for (let i = 0; i < this.beacons.length; i++) {
      if (this.beacons[i]!.collected) count++;
    }
    return count;
  }

  get allBeaconsCollected(): boolean {
    return this.beaconsCollected === this.beacons.length;
  }

  /** Starts the route timer if still in `ready` state. */
  startRoute(): void {
    if (this.phase !== "ready") return;
    this.phase = "running";
    this.emit({ type: "route_started" });
  }

  /** Resets all route progress, charges, beacons, and timer back to the start roof. */
  restartRoute(): CheckpointDef {
    this.phase = "running";
    this.routeTime = 0;
    this.charges = this.config.maxCharges;
    this.activeCheckpointId = this.initialCheckpointId;
    this.idleTime = 0;
    this.idleDim = 0;
    this.wasDimming = false;
    this.towerLit = false;
    this.falls = 0;
    this.resets = 0;
    this.lastPrompt = null;

    for (let i = 0; i < this.beacons.length; i++) {
      this.beacons[i]!.collected = false;
    }

    this.emit({ type: "route_restarted" });
    return this.getActiveCheckpoint();
  }

  getActiveCheckpoint(): CheckpointDef {
    return this.checkpoints.get(this.activeCheckpointId) ?? this.checkpoints.values().next().value!;
  }

  /**
   * Advances the beacon loop by `dt` seconds.
   * Returns a respawn position (cloned into `outRespawn` if provided) when a fall or
   * manual reset occurs so the caller can teleport the character controller cleanly.
   */
  update(dt: number, input: BeaconLoopInput, outRespawn?: Vec3): Vec3 | null {
    if (dt <= 0) return null;

    if (this.phase === "ready") {
      this.startRoute();
    }
    if (this.phase !== "running") {
      this.lastPrompt = null;
      return null;
    }

    this.routeTime += dt;

    // 1. Check fall-to-street or manual reset (R).
    if (input.playerPosition.y < this.config.fallYThreshold) {
      return this.applyCheckpointPenalty("fall", outRespawn);
    }
    if (input.resetPressed) {
      return this.applyCheckpointPenalty("manual", outRespawn);
    }

    // 2. Idle lantern dimming (pressure to keep moving, never a hard timer).
    this.updateIdleDim(dt, input.horizontalSpeed, input.grounded);

    // 3. Evaluate nearby beacon / tower interaction.
    this.lastPrompt = this.evaluatePrompt(input.playerPosition);

    if (this.lastPrompt && this.lastPrompt.canInteract) {
      if (this.lastPrompt.kind === "beacon") {
        if (this.config.autoCollectBeacons || input.interactPressed) {
          this.collectBeacon(this.lastPrompt.targetId);
        }
      } else if (this.lastPrompt.kind === "tower" && input.interactPressed) {
        this.deliverToTower();
      }
    }

    return null;
  }

  /** Explicit fall trigger for engines that use a trigger volume instead of Y threshold. */
  triggerFall(outRespawn?: Vec3): Vec3 | null {
    if (this.phase !== "running") return null;
    return this.applyCheckpointPenalty("fall", outRespawn);
  }

  /** Explicit checkpoint unlock (e.g. entering a checkpoint roof volume). */
  activateCheckpoint(checkpointId: string): boolean {
    if (!this.checkpoints.has(checkpointId)) return false;
    if (this.activeCheckpointId === checkpointId) return false;
    this.activeCheckpointId = checkpointId;
    this.emit({ type: "checkpoint_activated", checkpointId });
    return true;
  }

  getEndCardData(): EndCardData {
    return {
      routeTime: this.routeTime,
      chargesRemaining: this.charges,
      maxCharges: this.config.maxCharges,
      beaconsCollected: this.beaconsCollected,
      totalBeacons: this.totalBeacons,
      falls: this.falls,
      resets: this.resets,
    };
  }

  getSnapshot(): BeaconLoopSnapshot {
    return {
      phase: this.phase,
      routeTime: this.routeTime,
      charges: this.charges,
      maxCharges: this.config.maxCharges,
      beaconsCollected: this.beaconsCollected,
      totalBeacons: this.totalBeacons,
      activeCheckpointId: this.activeCheckpointId,
      idleTime: this.idleTime,
      idleDim: this.idleDim,
      towerLit: this.towerLit,
      falls: this.falls,
      resets: this.resets,
      prompt: this.lastPrompt,
    };
  }

  private updateIdleDim(dt: number, horizontalSpeed: number, grounded: boolean): void {
    const c = this.config;
    const isIdle = grounded && horizontalSpeed < c.idleSpeedThreshold;

    if (isIdle) {
      this.idleTime += dt;
      if (this.idleTime > c.idleGraceSeconds) {
        if (!this.wasDimming) {
          this.wasDimming = true;
          this.emit({ type: "idle_dim_started" });
        }
        this.idleDim = clamp(this.idleDim + c.idleDimRate * dt, 0, c.maxIdleDim);
      }
    } else {
      this.idleTime = 0;
      if (this.idleDim > 0) {
        this.idleDim = Math.max(0, this.idleDim - c.idleRecoveryRate * dt);
        if (this.idleDim === 0 && this.wasDimming) {
          this.wasDimming = false;
          this.emit({ type: "idle_dim_recovered" });
        }
      } else if (this.wasDimming) {
        this.wasDimming = false;
        this.emit({ type: "idle_dim_recovered" });
      }
    }
  }

  private evaluatePrompt(playerPos: Vec3): BeaconInteractionPrompt | null {
    const nextUncollected = this.getNextUncollectedBeacon();

    for (let i = 0; i < this.beacons.length; i++) {
      const b = this.beacons[i]!;
      if (b.collected) continue;
      if (distanceSq(playerPos, b.position) <= b.radius * b.radius) {
        const isAllowed =
          !this.config.requireOrder || (nextUncollected !== null && nextUncollected.id === b.id);
        return {
          kind: "beacon",
          targetId: b.id,
          canInteract: isAllowed,
          reason: isAllowed ? undefined : "wrong_order",
        };
      }
    }

    if (distanceSq(playerPos, this.towerPosition) <= this.towerRadius * this.towerRadius) {
      const ready = this.allBeaconsCollected;
      return {
        kind: "tower",
        targetId: "tower",
        canInteract: ready,
        reason: ready ? undefined : "beacons_remaining",
      };
    }

    return null;
  }

  private getNextUncollectedBeacon(): BeaconState | null {
    for (let i = 0; i < this.beacons.length; i++) {
      const b = this.beacons[i]!;
      if (!b.collected) return b;
    }
    return null;
  }

  private collectBeacon(beaconId: string): void {
    for (let i = 0; i < this.beacons.length; i++) {
      const b = this.beacons[i]!;
      if (b.id === beaconId && !b.collected) {
        b.collected = true;
        this.idleTime = 0;
        const relief = clamp01(this.config.beaconDimRelief);
        this.idleDim = lerp(this.idleDim, 0, relief);
        if (this.idleDim === 0 && this.wasDimming) {
          this.wasDimming = false;
          this.emit({ type: "idle_dim_recovered" });
        }

        if (b.checkpointId) {
          this.activateCheckpoint(b.checkpointId);
        }

        this.emit({
          type: "beacon_collected",
          beaconId: b.id,
          collectedCount: this.beaconsCollected,
          totalBeacons: this.totalBeacons,
        });
        return;
      }
    }
  }

  private deliverToTower(): void {
    this.towerLit = true;
    this.phase = "won";
    this.idleTime = 0;
    this.idleDim = 0;
    this.wasDimming = false;
    this.lastPrompt = null;
    this.emit({ type: "tower_delivered", endCard: this.getEndCardData() });
  }

  private applyCheckpointPenalty(kind: "fall" | "manual", outRespawn?: Vec3): Vec3 {
    if (kind === "fall") {
      this.falls++;
    } else {
      this.resets++;
    }

    this.charges = Math.max(0, this.charges - 1);
    this.idleTime = 0;
    this.idleDim = 0;
    this.wasDimming = false;

    if (this.charges <= 0) {
      this.phase = "lost";
      this.lastPrompt = null;
      this.emit({
        type: "route_lost",
        routeTime: this.routeTime,
        falls: this.falls,
        resets: this.resets,
      });
    } else {
      this.emit({
        type: kind === "fall" ? "fall_reset" : "manual_reset",
        checkpointId: this.activeCheckpointId,
        chargesRemaining: this.charges,
      });
    }

    const cp = this.getActiveCheckpoint();
    const target = outRespawn ?? this.respawnPos;
    target.x = cp.position.x;
    target.y = cp.position.y;
    target.z = cp.position.z;
    return target;
  }

  private emit(event: BeaconLoopEvent): void {
    this.onEvent?.(event);
  }
}
