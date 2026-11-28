import * as THREE from 'three';
import { clamp, damp, degToRad, smoothDamp, type Vec3 } from '@gameplay/math.js';
import type { BoxCollisionWorld } from './collisionWorld.js';

export interface CameraConfig {
  armLength: number;
  shoulderRight: number;
  shoulderUp: number;
  pivotHeight: number;
  baseFov: number;
  sprintFov: number;
  horizontalLag: number;
  verticalLag: number;
  minCollisionDist: number;
  maxTurnRollDeg: number;
  lookAheadSprint: number;
  mouseSensitivity: number;
}

const DEFAULT_CAMERA_CONFIG: CameraConfig = {
  armLength: 2.8,
  shoulderRight: 0.45,
  shoulderUp: 0.15,
  pivotHeight: 1.5,
  baseFov: 62,
  sprintFov: 70,
  horizontalLag: 0.08,
  verticalLag: 0.12,
  minCollisionDist: 0.25,
  maxTurnRollDeg: 2.0,
  lookAheadSprint: 0.6,
  mouseSensitivity: 0.0022,
};

export class ThirdPersonCamera {
  readonly camera: THREE.PerspectiveCamera;
  readonly config: CameraConfig;

  yaw = 0;
  pitch = degToRad(1.5); // 1.5 deg pitch down default

  private readonly pivotPos = new THREE.Vector3();
  private readonly pivotVel = { x: 0, y: 0, z: 0 };
  private readonly vxRef = { value: 0 };
  private readonly vyRef = { value: 0 };
  private readonly vzRef = { value: 0 };
  private readonly lookAhead = new THREE.Vector3();
  private readonly desiredCamPos = new THREE.Vector3();
  private readonly lookTarget = new THREE.Vector3();
  private readonly forward = new THREE.Vector3();
  private readonly right = new THREE.Vector3();
  private readonly up = new THREE.Vector3(0, 1, 0);

  private currentArmLength: number;
  private currentRoll = 0;
  private lastYaw = 0;
  private initialized = false;

  constructor(aspect: number, config: Partial<CameraConfig> = {}) {
    this.config = { ...DEFAULT_CAMERA_CONFIG, ...config };
    this.camera = new THREE.PerspectiveCamera(this.config.baseFov, aspect, 0.1, 450);
    this.currentArmLength = this.config.armLength;
  }

  addLookDelta(dx: number, dy: number): void {
    this.yaw -= dx * this.config.mouseSensitivity;
    this.pitch = clamp(
      this.pitch + dy * this.config.mouseSensitivity,
      degToRad(-55),
      degToRad(65),
    );
  }

  snapTo(feetPos: Vec3, yaw: number): void {
    this.yaw = yaw;
    this.lastYaw = yaw;
    this.pitch = degToRad(1.5);
    this.pivotPos.set(feetPos.x, feetPos.y + this.config.pivotHeight, feetPos.z);
    this.pivotVel.x = 0;
    this.pivotVel.y = 0;
    this.pivotVel.z = 0;
    this.lookAhead.set(0, 0, 0);
    this.currentArmLength = this.config.armLength;
    this.currentRoll = 0;
    this.initialized = true;
  }

  update(
    dt: number,
    feetPos: Vec3,
    velocity: Vec3,
    grounded: boolean,
    isSprinting: boolean,
    world: BoxCollisionWorld,
  ): void {
    const c = this.config;
    if (!this.initialized) {
      this.snapTo(feetPos, this.yaw);
    }

    const horizSpeed = Math.hypot(velocity.x, velocity.z);
    const sprintFactor = isSprinting && grounded ? clamp(horizSpeed / 8.5, 0, 1) : 0;

    // Look-ahead offset (0.6 m in movement direction at sprint speed).
    const targetAheadX = horizSpeed > 0.2 ? (velocity.x / horizSpeed) * c.lookAheadSprint * sprintFactor : 0;
    const targetAheadZ = horizSpeed > 0.2 ? (velocity.z / horizSpeed) * c.lookAheadSprint * sprintFactor : 0;
    this.lookAhead.x = damp(this.lookAhead.x, targetAheadX, 8, dt);
    this.lookAhead.z = damp(this.lookAhead.z, targetAheadZ, 8, dt);

    const targetPivotX = feetPos.x + this.lookAhead.x;
    const targetPivotY = feetPos.y + c.pivotHeight;
    const targetPivotZ = feetPos.z + this.lookAhead.z;

    // 80 ms horizontal, 120 ms vertical critically damped lag.
    this.vxRef.value = this.pivotVel.x;
    this.vyRef.value = this.pivotVel.y;
    this.vzRef.value = this.pivotVel.z;
    this.pivotPos.x = smoothDamp(this.pivotPos.x, targetPivotX, this.vxRef, c.horizontalLag, dt);
    this.pivotPos.y = smoothDamp(this.pivotPos.y, targetPivotY, this.vyRef, c.verticalLag, dt);
    this.pivotPos.z = smoothDamp(this.pivotPos.z, targetPivotZ, this.vzRef, c.horizontalLag, dt);
    this.pivotVel.x = this.vxRef.value;
    this.pivotVel.y = this.vyRef.value;
    this.pivotVel.z = this.vzRef.value;

    // Camera basis from yaw/pitch (yaw = 0 faces +Z, camera sits behind at -forward).
    const cosPitch = Math.cos(this.pitch);
    const sinPitch = Math.sin(this.pitch);
    const sinYaw = Math.sin(this.yaw);
    const cosYaw = Math.cos(this.yaw);

    this.forward.set(sinYaw * cosPitch, -sinPitch, cosYaw * cosPitch).normalize();
    this.right.set(cosYaw, 0, -sinYaw).normalize();

    // Shoulder-offset pivot.
    const shoulderX = this.pivotPos.x + this.right.x * c.shoulderRight;
    const shoulderY = this.pivotPos.y + c.shoulderUp;
    const shoulderZ = this.pivotPos.z + this.right.z * c.shoulderRight;

    // Collision pull-in from shoulder pivot backward along -forward.
    const hitDist = world.raycast(
      shoulderX,
      shoulderY,
      shoulderZ,
      -this.forward.x,
      -this.forward.y,
      -this.forward.z,
      c.armLength + 0.18,
    );
    const desiredArm = clamp(hitDist - 0.18, c.minCollisionDist, c.armLength);
    // Snap in fast on occlusion, recover smoothly to avoid jitter.
    if (desiredArm < this.currentArmLength) {
      this.currentArmLength = damp(this.currentArmLength, desiredArm, 28, dt);
    } else {
      this.currentArmLength = damp(this.currentArmLength, desiredArm, 10, dt);
    }

    this.desiredCamPos.set(
      shoulderX - this.forward.x * this.currentArmLength,
      shoulderY - this.forward.y * this.currentArmLength,
      shoulderZ - this.forward.z * this.currentArmLength,
    );
    this.camera.position.copy(this.desiredCamPos);

    // Look target ahead of shoulder pivot so courier + lantern stay framed on the left-center.
    this.lookTarget.set(
      shoulderX + this.forward.x * 6,
      shoulderY + this.forward.y * 6,
      shoulderZ + this.forward.z * 6,
    );
    this.camera.lookAt(this.lookTarget);

    // Slight 2 deg roll into turns.
    const yawRate = dt > 1e-5 ? (this.yaw - this.lastYaw) / dt : 0;
    this.lastYaw = this.yaw;
    const targetRoll = clamp(yawRate * 0.012, -1, 1) * degToRad(c.maxTurnRollDeg);
    this.currentRoll = damp(this.currentRoll, targetRoll, 10, dt);
    this.camera.rotateZ(this.currentRoll);

    // FOV 62 -> 70 at full sprint; no FOV change on jump.
    const targetFov = c.baseFov + (c.sprintFov - c.baseFov) * sprintFactor;
    if (Math.abs(this.camera.fov - targetFov) > 0.02) {
      this.camera.fov = damp(this.camera.fov, targetFov, 7, dt);
      this.camera.updateProjectionMatrix();
    }
    void this.up;
  }
}
