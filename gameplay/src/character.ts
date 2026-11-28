/**
 * Third-person character controller.
 *
 * Framework-agnostic: it never imports an engine or a physics library. Horizontal
 * intent, acceleration, jumping, crouching, slope response, and the state machine
 * live here; the capsule sweep is supplied by a {@link CharacterCollisionWorld}.
 *
 * Units are meters and seconds. `position` is the feet (bottom of the capsule).
 */

import {
  clamp,
  copy,
  directionFromYaw,
  dot,
  DOWN,
  length,
  moveTowardsAngle,
  normalize,
  projectOnPlane,
  rightFromYaw,
  UP,
  vec3,
  yawFromDirection,
  type Vec3,
} from "./math.js";
import {
  FlatGroundWorld,
  type CapsuleMoveResult,
  type CharacterCollisionWorld,
} from "./collision.js";

export type CharacterState =
  | "idle"
  | "walk"
  | "run"
  | "jump"
  | "fall"
  | "crouch"
  | "crouchWalk"
  | "slide";

export interface CharacterInput {
  /** -1 left .. 1 right, relative to the camera. */
  moveX: number;
  /** -1 back .. 1 forward, relative to the camera. */
  moveY: number;
  jumpPressed: boolean;
  jumpHeld?: boolean;
  crouchHeld?: boolean;
  runHeld?: boolean;
}

export interface CharacterConfig {
  radius: number;
  standHeight: number;
  crouchHeight: number;
  walkSpeed: number;
  runSpeed: number;
  crouchSpeed: number;
  groundAcceleration: number;
  groundDeceleration: number;
  airAcceleration: number;
  airDrag: number;
  turnSpeed: number;
  /** Fraction of `turnSpeed` available while airborne. */
  airTurnMultiplier: number;
  gravity: number;
  jumpHeight: number;
  /** Multiplier applied to upward velocity when jump is released early. */
  jumpCutMultiplier: number;
  maxFallSpeed: number;
  coyoteTime: number;
  jumpBufferTime: number;
  slopeLimitDeg: number;
  stepHeight: number;
  snapToGroundDistance: number;
  crouchTransitionSpeed: number;
  /** Downward velocity used to keep the capsule glued to the ground. */
  groundStickSpeed: number;
  /** Largest delta accepted by a single update; larger values are clamped. */
  maxUpdateDelta: number;
}

export const DEFAULT_CHARACTER_CONFIG: Readonly<CharacterConfig> = Object.freeze({
  radius: 0.35,
  standHeight: 1.8,
  crouchHeight: 1.1,
  walkSpeed: 2.2,
  runSpeed: 5.5,
  crouchSpeed: 1.2,
  groundAcceleration: 45,
  groundDeceleration: 60,
  airAcceleration: 12,
  airDrag: 2,
  turnSpeed: 12,
  airTurnMultiplier: 0.35,
  gravity: 22,
  jumpHeight: 1.15,
  jumpCutMultiplier: 0.45,
  maxFallSpeed: 40,
  coyoteTime: 0.12,
  jumpBufferTime: 0.15,
  slopeLimitDeg: 46,
  stepHeight: 0.35,
  snapToGroundDistance: 0.3,
  crouchTransitionSpeed: 6,
  groundStickSpeed: 2,
  maxUpdateDelta: 0.1,
});

export interface CharacterStateInput {
  grounded: boolean;
  velocityY: number;
  crouching: boolean;
  horizontalSpeed: number;
  walkSpeed: number;
  runSpeed: number;
  onSteepSlope: boolean;
}

/** Pure state resolution so animation and gameplay agree on one source of truth. */
export function resolveCharacterState(input: CharacterStateInput): CharacterState {
  if (!input.grounded) {
    return input.velocityY > 0.05 ? "jump" : "fall";
  }
  if (input.onSteepSlope) return "slide";
  if (input.crouching) {
    return input.horizontalSpeed > 0.1 ? "crouchWalk" : "crouch";
  }
  const runThreshold = Math.max(input.walkSpeed, (input.walkSpeed + input.runSpeed) * 0.5);
  if (input.horizontalSpeed > runThreshold) return "run";
  if (input.horizontalSpeed > 0.1) return "walk";
  return "idle";
}

export interface CharacterSnapshot {
  position: Vec3;
  velocity: Vec3;
  yaw: number;
  state: CharacterState;
  grounded: boolean;
  groundNormal: Vec3;
  height: number;
  crouching: boolean;
  horizontalSpeed: number;
}

export class CharacterController {
  readonly config: CharacterConfig;
  readonly position: Vec3;
  readonly velocity: Vec3;
  readonly groundNormal: Vec3;

  yaw = 0;
  state: CharacterState = "idle";
  grounded = true;
  height: number;
  crouching = false;

  jumpBufferTimer = 0;
  coyoteTimer = 0;

  /** Result of the most recent capsule sweep, for debugging and VFX hooks. */
  lastMove: CapsuleMoveResult | null = null;

  private readonly world: CharacterCollisionWorld;
  private previousJumpHeld = false;
  private readonly wishDir = vec3();
  private readonly moveDelta = vec3();
  private readonly forward = vec3();
  private readonly right = vec3();
  private readonly downhill = vec3();

  constructor(config: Partial<CharacterConfig> = {}, world?: CharacterCollisionWorld) {
    this.config = { ...DEFAULT_CHARACTER_CONFIG, ...config };
    this.world = world ?? new FlatGroundWorld(0);
    this.height = this.config.standHeight;
    this.position = vec3();
    this.velocity = vec3();
    this.groundNormal = copy(vec3(), UP);
  }

  get horizontalSpeed(): number {
    return Math.hypot(this.velocity.x, this.velocity.z);
  }

  get jumpVelocity(): number {
    return Math.sqrt(2 * this.config.gravity * this.config.jumpHeight);
  }

  get eyeHeight(): number {
    return this.height * 0.9;
  }

  /** Center of the current capsule; handy for debug draws. */
  get capsuleCenter(): Vec3 {
    return vec3(this.position.x, this.position.y + this.height * 0.5, this.position.z);
  }

  teleport(x: number, y: number, z: number): void {
    this.position.x = x;
    this.position.y = y;
    this.position.z = z;
    this.velocity.x = 0;
    this.velocity.y = 0;
    this.velocity.z = 0;
    this.grounded = true;
    this.coyoteTimer = this.config.coyoteTime;
    this.jumpBufferTimer = 0;
    copy(this.groundNormal, UP);
    this.state = "idle";
  }

  update(dt: number, input: CharacterInput, cameraYaw = this.yaw): void {
    const c = this.config;
    dt = clamp(dt, 0, c.maxUpdateDelta);
    if (dt === 0) return;

    this.jumpBufferTimer = Math.max(0, this.jumpBufferTimer - dt);
    if (input.jumpPressed) this.jumpBufferTimer = c.jumpBufferTime;

    this.updateHeight(dt, input.crouchHeld === true);
    this.computeWishDirection(input, cameraYaw);

    const wantsCrouch = this.crouching;
    const targetSpeed = wantsCrouch
      ? c.crouchSpeed
      : input.runHeld
        ? c.runSpeed
        : c.walkSpeed;

    const slopeAngle = Math.acos(clamp(this.groundNormal.y, -1, 1));
    const slopeLimit = (c.slopeLimitDeg * Math.PI) / 180;
    const onSteepSlope = this.grounded && slopeAngle > slopeLimit + 1e-4;

    if (onSteepSlope) {
      this.applySlide(dt, slopeAngle);
    }

    const control = onSteepSlope ? 0.25 : 1;
    const wishSpeed = targetSpeed * length(this.wishDir);

    if (this.grounded) {
      const accel =
        length(this.wishDir) > 0.001 ? c.groundAcceleration * control : c.groundDeceleration;
      this.accelerateHorizontal(dt, this.wishDir, wishSpeed, accel);
    } else {
      const accel = length(this.wishDir) > 0.001 ? c.airAcceleration : c.airDrag;
      this.accelerateHorizontal(dt, this.wishDir, wishSpeed, accel);
    }

    if (this.jumpBufferTimer > 0 && (this.grounded || this.coyoteTimer > 0)) {
      this.velocity.y = this.jumpVelocity;
      this.grounded = false;
      this.coyoteTimer = 0;
      this.jumpBufferTimer = 0;
    }

    // When the caller does not model jump release, treat the button as held so
    // the jump is not cut on the frame after the press.
    const jumpHeld = input.jumpHeld ?? true;
    if (this.previousJumpHeld && !jumpHeld && this.velocity.y > 0) {
      this.velocity.y *= c.jumpCutMultiplier;
    }
    this.previousJumpHeld = jumpHeld;

    if (!this.grounded || this.velocity.y > 0) {
      this.velocity.y -= c.gravity * dt;
      if (this.velocity.y < -c.maxFallSpeed) this.velocity.y = -c.maxFallSpeed;
    } else {
      this.velocity.y = -c.groundStickSpeed;
    }

    this.moveDelta.x = this.velocity.x * dt;
    this.moveDelta.y = this.velocity.y * dt;
    this.moveDelta.z = this.velocity.z * dt;

    const result = this.world.moveCapsule({
      position: this.position,
      displacement: this.moveDelta,
      radius: c.radius,
      height: this.height,
      slopeLimitCos: Math.cos(slopeLimit),
      stepHeight: c.stepHeight,
      snapToGround: this.grounded ? c.snapToGroundDistance : 0,
    });
    this.lastMove = result;

    copy(this.position, result.position);
    copy(this.groundNormal, result.groundNormal);
    this.grounded = result.grounded;

    if (result.hitCeiling && this.velocity.y > 0) {
      this.velocity.y = 0;
    }

    if (this.grounded) {
      this.coyoteTimer = c.coyoteTime;
      if (this.velocity.y < 0) this.velocity.y = -c.groundStickSpeed;
    } else {
      this.coyoteTimer = Math.max(0, this.coyoteTimer - dt);
    }

    if (length(this.wishDir) > 0.001) {
      const targetYaw = yawFromDirection(this.wishDir);
      const turn = c.turnSpeed * (this.grounded ? 1 : c.airTurnMultiplier) * dt;
      this.yaw = moveTowardsAngle(this.yaw, targetYaw, turn);
    }

    const finalSlope = Math.acos(clamp(this.groundNormal.y, -1, 1));
    this.state = resolveCharacterState({
      grounded: this.grounded,
      velocityY: this.velocity.y,
      crouching: this.crouching,
      horizontalSpeed: this.horizontalSpeed,
      walkSpeed: c.walkSpeed,
      runSpeed: c.runSpeed,
      onSteepSlope: this.grounded && finalSlope > slopeLimit + 1e-4,
    });
  }

  getSnapshot(): CharacterSnapshot {
    return {
      position: { ...this.position },
      velocity: { ...this.velocity },
      yaw: this.yaw,
      state: this.state,
      grounded: this.grounded,
      groundNormal: { ...this.groundNormal },
      height: this.height,
      crouching: this.crouching,
      horizontalSpeed: this.horizontalSpeed,
    };
  }

  private computeWishDirection(input: CharacterInput, cameraYaw: number): void {
    const x = clamp(input.moveX, -1, 1);
    const z = clamp(input.moveY, -1, 1);
    directionFromYaw(this.forward, cameraYaw);
    rightFromYaw(this.right, cameraYaw);
    this.wishDir.x = this.right.x * x + this.forward.x * z;
    this.wishDir.y = 0;
    this.wishDir.z = this.right.z * x + this.forward.z * z;
    const len = length(this.wishDir);
    if (len > 1) {
      this.wishDir.x /= len;
      this.wishDir.y = 0;
      this.wishDir.z /= len;
    }
  }

  private accelerateHorizontal(dt: number, wish: Vec3, wishSpeed: number, accel: number): void {
    const targetX = wish.x * wishSpeed;
    const targetZ = wish.z * wishSpeed;
    const maxDelta = accel * dt;
    const dx = targetX - this.velocity.x;
    const dz = targetZ - this.velocity.z;
    const dist = Math.hypot(dx, dz);
    if (dist <= maxDelta || dist < 1e-9) {
      this.velocity.x = targetX;
      this.velocity.z = targetZ;
    } else {
      const s = maxDelta / dist;
      this.velocity.x += dx * s;
      this.velocity.z += dz * s;
    }
  }

  private applySlide(dt: number, slopeAngle: number): void {
    const c = this.config;
    projectOnPlane(this.downhill, DOWN, this.groundNormal);
    if (normalize(this.downhill, this.downhill) < 1e-5) return;

    // Cancel any uphill intent, then accelerate along the fall line.
    const uphill = dot(this.velocity, this.downhill);
    if (uphill < 0) {
      this.velocity.x -= this.downhill.x * uphill;
      this.velocity.z -= this.downhill.z * uphill;
    }
    const slideAccel = c.gravity * Math.sin(slopeAngle);
    this.velocity.x += this.downhill.x * slideAccel * dt;
    this.velocity.z += this.downhill.z * slideAccel * dt;
  }

  private updateHeight(dt: number, crouchHeld: boolean): void {
    const c = this.config;
    const standTarget = crouchHeld ? c.crouchHeight : c.standHeight;
    let target = standTarget;

    if (target > this.height) {
      if (!this.world.canStand(this.position, c.radius, c.standHeight)) {
        target = this.height;
      }
    }

    if (target > this.height) {
      this.height = Math.min(target, this.height + c.crouchTransitionSpeed * dt);
    } else if (target < this.height) {
      this.height = Math.max(target, this.height - c.crouchTransitionSpeed * dt);
    }

    this.crouching = this.height < c.standHeight - 1e-4;
  }
}
