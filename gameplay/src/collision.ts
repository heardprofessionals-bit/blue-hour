/**
 * Collision boundary used by the character controller.
 *
 * The controller owns intent (input, acceleration, jump, state) and delegates the
 * capsule sweep to a collision backend. `FlatGroundWorld` is a dependency-free
 * default for tests, prototypes, and flat levels; `RapierCharacterWorld` lives in
 * `physics/rapier.ts`.
 */

import { copy, UP, vec3, type Vec3 } from "./math.js";

export interface CapsuleMoveInput {
  /** Feet position. The capsule extends upward from here. */
  position: Vec3;
  displacement: Vec3;
  radius: number;
  /** Total capsule height, feet to head. */
  height: number;
  /** cos(max walkable slope angle). */
  slopeLimitCos: number;
  stepHeight: number;
  /** Downward probe distance used to keep the capsule glued to slopes and steps. */
  snapToGround: number;
}

export interface CapsuleMoveResult {
  /** New feet position after collision resolution. */
  position: Vec3;
  grounded: boolean;
  /** Unit surface normal of the ground contact when grounded. */
  groundNormal: Vec3;
  hitCeiling: boolean;
  /** True when the sweep climbed a step or ledge. */
  steppedUp: boolean;
}

export interface CharacterCollisionWorld {
  moveCapsule(input: CapsuleMoveInput): CapsuleMoveResult;
  /** Used before growing a crouched capsule; return false when something blocks standing. */
  canStand(position: Vec3, radius: number, height: number): boolean;
}

/** Flat, infinite ground plane at `groundY`. Useful for tests and flat prototype levels. */
export class FlatGroundWorld implements CharacterCollisionWorld {
  constructor(public groundY = 0) {}

  moveCapsule(input: CapsuleMoveInput): CapsuleMoveResult {
    const next = vec3(
      input.position.x + input.displacement.x,
      input.position.y + input.displacement.y,
      input.position.z + input.displacement.z,
    );
    let grounded = false;

    if (next.y <= this.groundY) {
      next.y = this.groundY;
      grounded = input.displacement.y <= 0;
    }

    return {
      position: next,
      grounded,
      groundNormal: copy(vec3(), UP),
      hitCeiling: false,
      steppedUp: false,
    };
  }

  canStand(): boolean {
    return true;
  }
}
