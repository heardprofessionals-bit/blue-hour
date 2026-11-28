import type * as THREE from 'three';
import { clamp01, type Vec3 } from '@gameplay/math.js';
import type { BeaconData, CheckpointData, GreyboxLevel } from './level.js';

export interface EndCardData {
  won: boolean;
  routeTimeSec: number;
  chargesRemaining: number;
  beaconsCollected: number;
  totalBeacons: number;
}

export interface GameHooks {
  onBeaconCollected?: (beacon: BeaconData, totalCollected: number) => void;
  onCheckpointReached?: (checkpoint: CheckpointData) => void;
  onChargeLost?: (chargesRemaining: number) => void;
  onRouteWin?: (data: EndCardData) => void;
  onRouteRestart?: () => void;
}

export class GameStateManager {
  charges = 3;
  readonly maxCharges = 3;
  activeCheckpointIndex = 0;
  routeTimeSec = 0;
  timerRunning = false;
  finished = false;
  beaconsCollected = 0;

  // Lantern dims when standing still > 3 s (pressure to keep moving, never hard timer)
  idleTimeSec = 0;
  lanternIntensity = 1.0;

  nearbyBeacon: BeaconData | null = null;
  nearTowerGoal = false;

  private readonly hooks: GameHooks;

  constructor(hooks: GameHooks = {}) {
    this.hooks = hooks;
  }

  resetRoute(level: GreyboxLevel): CheckpointData {
    this.charges = this.maxCharges;
    this.activeCheckpointIndex = 0;
    this.routeTimeSec = 0;
    this.timerRunning = false;
    this.finished = false;
    this.beaconsCollected = 0;
    this.idleTimeSec = 0;
    this.lanternIntensity = 1.0;
    this.nearbyBeacon = null;
    this.nearTowerGoal = false;

    for (let i = 0; i < level.beacons.length; i++) {
      const b = level.beacons[i]!;
      b.collected = false;
      b.mesh.visible = true;
      b.light.intensity = 2.4;
    }

    for (let i = 0; i < level.checkpoints.length; i++) {
      const cp = level.checkpoints[i]!;
      const mat = cp.mesh.material as THREE.MeshStandardMaterial;
      mat.emissiveIntensity = i === 0 ? 0.6 : 0.2;
    }

    level.towerLight.intensity = 0.5;
    level.towerSpireMat.emissiveIntensity = 0.2;

    this.hooks.onRouteRestart?.();
    return level.checkpoints[0]!;
  }

  getActiveCheckpoint(level: GreyboxLevel): CheckpointData {
    return level.checkpoints[this.activeCheckpointIndex] ?? level.checkpoints[0]!;
  }

  update(
    dt: number,
    playerPos: Vec3,
    horizontalSpeed: number,
    interactPressed: boolean,
    level: GreyboxLevel,
  ): { fallReset: boolean; fullRestart: boolean; endCard: EndCardData | null } {
    if (this.finished) {
      return { fallReset: false, fullRestart: false, endCard: null };
    }

    if (!this.timerRunning && horizontalSpeed > 0.3) {
      this.timerRunning = true;
    }
    if (this.timerRunning) {
      this.routeTimeSec += dt;
    }

    // Lantern dimming when idle > 3 s
    if (horizontalSpeed < 0.25) {
      this.idleTimeSec += dt;
      if (this.idleTimeSec > 3.0) {
        this.lanternIntensity = Math.max(0.28, this.lanternIntensity - dt * 0.14);
      }
    } else {
      this.idleTimeSec = 0;
      this.lanternIntensity = clamp01(this.lanternIntensity + dt * 1.2);
    }

    // Checkpoints
    for (let i = this.activeCheckpointIndex + 1; i < level.checkpoints.length; i++) {
      const cp = level.checkpoints[i]!;
      const dx = playerPos.x - cp.spawn.x;
      const dy = playerPos.y - cp.spawn.y;
      const dz = playerPos.z - cp.spawn.z;
      if (dx * dx + dz * dz < 4.5 && Math.abs(dy) < 2.5) {
        this.activeCheckpointIndex = i;
        const mat = cp.mesh.material as THREE.MeshStandardMaterial;
        mat.emissiveIntensity = 0.85;
        this.hooks.onCheckpointReached?.(cp);
      }
    }

    // Nearby beacon
    this.nearbyBeacon = null;
    for (let i = 0; i < level.beacons.length; i++) {
      const b = level.beacons[i]!;
      if (b.collected) continue;
      const dx = playerPos.x - b.position.x;
      const dy = (playerPos.y + 1.0) - b.position.y;
      const dz = playerPos.z - b.position.z;
      if (dx * dx + dy * dy + dz * dz < 7.5) {
        this.nearbyBeacon = b;
        break;
      }
    }

    if (interactPressed && this.nearbyBeacon) {
      this.nearbyBeacon.collected = true;
      this.nearbyBeacon.mesh.visible = false;
      this.nearbyBeacon.light.intensity = 0;
      this.beaconsCollected++;
      this.lanternIntensity = 1.0;
      this.hooks.onBeaconCollected?.(this.nearbyBeacon, this.beaconsCollected);
      this.nearbyBeacon = null;
    }

    // Tower goal check
    const tdx = playerPos.x - level.towerGoal.x;
    const tdy = playerPos.y - level.towerGoal.y;
    const tdz = playerPos.z - level.towerGoal.z;
    this.nearTowerGoal = tdx * tdx + tdz * tdz < 12.0 && Math.abs(tdy) < 3.0;

    if (interactPressed && this.nearTowerGoal) {
      this.finished = true;
      this.timerRunning = false;
      level.towerLight.intensity = 5.0;
      level.towerSpireMat.emissiveIntensity = 1.8;
      const endCard: EndCardData = {
        won: true,
        routeTimeSec: this.routeTimeSec,
        chargesRemaining: this.charges,
        beaconsCollected: this.beaconsCollected,
        totalBeacons: level.beacons.length,
      };
      this.hooks.onRouteWin?.(endCard);
      return { fallReset: false, fullRestart: false, endCard };
    }

    // Fall check (< 1 s reset to last checkpoint, costs 1 charge)
    if (playerPos.y < level.fallY) {
      this.charges = Math.max(0, this.charges - 1);
      this.hooks.onChargeLost?.(this.charges);
      if (this.charges <= 0) {
        return { fallReset: false, fullRestart: true, endCard: null };
      }
      return { fallReset: true, fullRestart: false, endCard: null };
    }

    return { fallReset: false, fullRestart: false, endCard: null };
  }
}
