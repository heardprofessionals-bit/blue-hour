import {
  CharacterController,
  type CharacterInput,
} from '@gameplay/character.js';
import { clamp, clamp01, directionFromYaw, lerp, vec3, type Vec3 } from '@gameplay/math.js';
import type { BoxCollisionWorld } from './collisionWorld.js';

export interface ZipAnchor {
  id: string;
  position: Vec3;
  maxRange: number;
}

export type TraversalMode = 'locomotion' | 'mantle' | 'zip';

export interface TraversalInput extends CharacterInput {
  aimZipHeld: boolean;
  aimZipReleased: boolean;
  cameraForward: Vec3;
  cameraOrigin: Vec3;
}

export class TraversalSystem {
  readonly controller: CharacterController;
  mode: TraversalMode = 'locomotion';
  highlightedAnchor: ZipAnchor | null = null;
  activeAnchor: ZipAnchor | null = null;

  // Mantle state (ENG-02: 0.6-1.6 m ledge, 0.35 s warp, momentum preserved)
  private mantleTimer = 0;
  private readonly mantleDuration = 0.35;
  private readonly mantleStart = vec3();
  private readonly mantleTarget = vec3();
  private readonly mantleExitVel = vec3();
  private readonly forwardDir = vec3();

  // Zip state (ENG-03: ~0.8 s at 15 m, curved pull, cancelable)
  private zipTimer = 0;
  private zipDuration = 0.8;
  private readonly zipStart = vec3();
  private readonly zipEnd = vec3();
  private readonly zipExitVel = vec3();

  private readonly charInput: CharacterInput = {
    moveX: 0,
    moveY: 0,
    jumpPressed: false,
    jumpHeld: false,
    crouchHeld: false,
    runHeld: false,
  };

  constructor(world: BoxCollisionWorld) {
    this.controller = new CharacterController(
      {
        walkSpeed: 4.5,
        runSpeed: 8.5,
        groundAcceleration: 52,
        groundDeceleration: 65,
        airAcceleration: 18,
        airDrag: 1.2,
        gravity: 24,
        jumpHeight: 1.55,
        jumpCutMultiplier: 0.45,
        coyoteTime: 0.12,
        jumpBufferTime: 0.1,
        stepHeight: 0.35,
        snapToGroundDistance: 0.3,
      },
      world,
    );
  }

  resetTo(x: number, y: number, z: number, yaw = 0): void {
    this.mode = 'locomotion';
    this.highlightedAnchor = null;
    this.activeAnchor = null;
    this.mantleTimer = 0;
    this.zipTimer = 0;
    this.controller.yaw = yaw;
    this.controller.teleport(x, y, z);
  }

  update(
    dt: number,
    input: TraversalInput,
    cameraYaw: number,
    world: BoxCollisionWorld,
    anchors: readonly ZipAnchor[],
  ): void {
    // 1. Zip aim highlight while RMB held in locomotion.
    if (this.mode === 'locomotion' && input.aimZipHeld) {
      this.highlightedAnchor = this.findBestZipAnchor(
        input.cameraOrigin,
        input.cameraForward,
        anchors,
      );
    } else if (!input.aimZipHeld && !input.aimZipReleased) {
      this.highlightedAnchor = null;
    }

    // 2. Start zip when RMB released on a highlighted anchor.
    if (this.mode === 'locomotion' && input.aimZipReleased && this.highlightedAnchor) {
      this.startZip(this.highlightedAnchor);
      this.highlightedAnchor = null;
      return;
    }

    // 3. Active zip update.
    if (this.mode === 'zip') {
      if (input.jumpPressed) {
        this.cancelZip(true);
        return;
      }
      this.updateZip(dt);
      return;
    }

    // 4. Active mantle update.
    if (this.mode === 'mantle') {
      this.updateMantle(dt);
      return;
    }

    // 5. Standard locomotion via Imani's CharacterController.
    this.charInput.moveX = input.moveX;
    this.charInput.moveY = input.moveY;
    this.charInput.jumpPressed = input.jumpPressed;
    this.charInput.jumpHeld = input.jumpHeld;
    this.charInput.crouchHeld = false;
    this.charInput.runHeld = input.runHeld;

    this.controller.update(dt, this.charInput, cameraYaw);

    // 6. ENG-02: Automatic mantle when airborne (or jumping) into a 0.6-1.6 m ledge.
    if (!this.controller.grounded && (input.moveY > 0.1 || Math.abs(input.moveX) > 0.1 || this.controller.horizontalSpeed > 1.0)) {
      directionFromYaw(this.forwardDir, this.controller.yaw);
      if (
        world.findMantleLedge(
          this.controller.position,
          this.forwardDir.x,
          this.forwardDir.z,
          this.controller.config.radius,
          this.controller.config.standHeight,
          0.6,
          1.6,
          this.mantleTarget,
        )
      ) {
        this.startMantle(input.runHeld === true);
      }
    }
  }

  private startMantle(runHeld: boolean): void {
    this.mode = 'mantle';
    this.mantleTimer = 0;
    this.mantleStart.x = this.controller.position.x;
    this.mantleStart.y = this.controller.position.y;
    this.mantleStart.z = this.controller.position.z;

    const exitSpeed = Math.max(
      this.controller.horizontalSpeed,
      runHeld ? this.controller.config.runSpeed * 0.92 : this.controller.config.walkSpeed,
    );
    directionFromYaw(this.forwardDir, this.controller.yaw);
    this.mantleExitVel.x = this.forwardDir.x * exitSpeed;
    this.mantleExitVel.y = 0;
    this.mantleExitVel.z = this.forwardDir.z * exitSpeed;
  }

  private updateMantle(dt: number): void {
    this.mantleTimer += dt;
    const t = clamp01(this.mantleTimer / this.mantleDuration);
    // Smoothstep XZ, faster vertical lift first so feet clear the lip cleanly.
    const easeXZ = t * t * (3 - 2 * t);
    const easeY = 1 - Math.pow(1 - t, 2.4);

    this.controller.position.x = lerp(this.mantleStart.x, this.mantleTarget.x, easeXZ);
    this.controller.position.y = lerp(this.mantleStart.y, this.mantleTarget.y, easeY);
    this.controller.position.z = lerp(this.mantleStart.z, this.mantleTarget.z, easeXZ);
    this.controller.velocity.x = this.mantleExitVel.x;
    this.controller.velocity.y = 0;
    this.controller.velocity.z = this.mantleExitVel.z;
    this.controller.grounded = false;

    if (t >= 1) {
      this.mode = 'locomotion';
      this.controller.grounded = true;
      this.controller.coyoteTimer = this.controller.config.coyoteTime;
      this.controller.velocity.x = this.mantleExitVel.x;
      this.controller.velocity.y = -this.controller.config.groundStickSpeed;
      this.controller.velocity.z = this.mantleExitVel.z;
    }
  }

  private findBestZipAnchor(
    camOrigin: Vec3,
    camForward: Vec3,
    anchors: readonly ZipAnchor[],
  ): ZipAnchor | null {
    const feet = this.controller.position;
    let best: ZipAnchor | null = null;
    let bestScore = 0.86; // ~30 deg cone

    for (let i = 0; i < anchors.length; i++) {
      const a = anchors[i]!;
      const dxPlayer = a.position.x - feet.x;
      const dyPlayer = a.position.y - (feet.y + 1.2);
      const dzPlayer = a.position.z - feet.z;
      const distPlayer = Math.hypot(dxPlayer, dyPlayer, dzPlayer);
      if (distPlayer < 2.5 || distPlayer > a.maxRange) continue;

      const dxCam = a.position.x - camOrigin.x;
      const dyCam = a.position.y - camOrigin.y;
      const dzCam = a.position.z - camOrigin.z;
      const distCam = Math.hypot(dxCam, dyCam, dzCam);
      if (distCam < 1e-4) continue;

      const dotAim =
        (dxCam * camForward.x + dyCam * camForward.y + dzCam * camForward.z) / distCam;
      if (dotAim > bestScore) {
        bestScore = dotAim;
        best = a;
      }
    }

    return best;
  }

  private startZip(anchor: ZipAnchor): void {
    this.mode = 'zip';
    this.activeAnchor = anchor;
    this.zipTimer = 0;

    this.zipStart.x = this.controller.position.x;
    this.zipStart.y = this.controller.position.y;
    this.zipStart.z = this.controller.position.z;

    // Land slightly past/below the anchor point so the player clears the edge.
    this.zipEnd.x = anchor.position.x;
    this.zipEnd.y = anchor.position.y - 0.35;
    this.zipEnd.z = anchor.position.z;

    const dx = this.zipEnd.x - this.zipStart.x;
    const dy = this.zipEnd.y - this.zipStart.y;
    const dz = this.zipEnd.z - this.zipStart.z;
    const dist = Math.hypot(dx, dy, dz);

    // ~0.8 s at 15 m.
    this.zipDuration = clamp((dist / 15) * 0.8, 0.35, 1.35);

    const inv = dist > 1e-4 ? 1 / dist : 0;
    const exitSpeed = Math.min(13.5, Math.max(8.5, dist / this.zipDuration));
    this.zipExitVel.x = dx * inv * exitSpeed;
    this.zipExitVel.y = Math.max(2.5, dy * inv * exitSpeed * 0.5);
    this.zipExitVel.z = dz * inv * exitSpeed;
  }

  private updateZip(dt: number): void {
    this.zipTimer += dt;
    const t = clamp01(this.zipTimer / this.zipDuration);
    const ease = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;

    // Subtle curved arc (parabolic dip/lift).
    const arc = Math.sin(t * Math.PI) * 1.1;

    this.controller.position.x = lerp(this.zipStart.x, this.zipEnd.x, ease);
    this.controller.position.y = lerp(this.zipStart.y, this.zipEnd.y, ease) + arc;
    this.controller.position.z = lerp(this.zipStart.z, this.zipEnd.z, ease);
    this.controller.velocity.x = this.zipExitVel.x;
    this.controller.velocity.y = this.zipExitVel.y;
    this.controller.velocity.z = this.zipExitVel.z;
    this.controller.grounded = false;

    if (t >= 1) {
      this.cancelZip(false);
    }
  }

  private cancelZip(jumpedOff: boolean): void {
    this.mode = 'locomotion';
    this.activeAnchor = null;
    this.controller.grounded = false;
    this.controller.coyoteTimer = 0;
    this.controller.velocity.x = this.zipExitVel.x * (jumpedOff ? 0.85 : 0.75);
    this.controller.velocity.y = jumpedOff
      ? this.controller.jumpVelocity * 0.9
      : Math.max(1.5, this.zipExitVel.y * 0.5);
    this.controller.velocity.z = this.zipExitVel.z * (jumpedOff ? 0.85 : 0.75);
  }
}
