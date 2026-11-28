import {
  type CapsuleMoveInput,
  type CapsuleMoveResult,
  type CharacterCollisionWorld,
} from '@gameplay/collision.js';
import { UP, copy, vec3, type Vec3 } from '@gameplay/math.js';

export interface BoxCollider {
  minX: number;
  minY: number;
  minZ: number;
  maxX: number;
  maxY: number;
  maxZ: number;
  mantleable: boolean;
  tag?: string;
}

/**
 * Zero-allocation AABB collision world implementing `CharacterCollisionWorld`.
 * Supports capsule-vs-box sliding, step-up, ground snapping, mantle ledge queries,
 * and camera occlusion raycasts.
 */
export class BoxCollisionWorld implements CharacterCollisionWorld {
  readonly boxes: BoxCollider[] = [];

  private readonly resultPos = vec3();
  private readonly resultNormal = vec3(0, 1, 0);
  private readonly moveResult: CapsuleMoveResult = {
    position: this.resultPos,
    grounded: false,
    groundNormal: this.resultNormal,
    hitCeiling: false,
    steppedUp: false,
  };

  addBox(
    minX: number,
    minY: number,
    minZ: number,
    maxX: number,
    maxY: number,
    maxZ: number,
    mantleable = true,
    tag?: string,
  ): BoxCollider {
    const box: BoxCollider = { minX, minY, minZ, maxX, maxY, maxZ, mantleable, tag };
    this.boxes.push(box);
    return box;
  }

  clear(): void {
    this.boxes.length = 0;
  }

  moveCapsule(input: CapsuleMoveInput): CapsuleMoveResult {
    const r = input.radius;
    const h = input.height;

    let x = input.position.x + input.displacement.x;
    let y = input.position.y + input.displacement.y;
    let z = input.position.z + input.displacement.z;

    let grounded = false;
    let hitCeiling = false;
    let steppedUp = false;

    const boxes = this.boxes;
    const count = boxes.length;

    // 1. Horizontal resolution (with automatic step-up for small curbs <= stepHeight).
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < count; i++) {
        const b = boxes[i]!;
        // Vertical overlap check between capsule [y, y + h] and box [b.minY, b.maxY]
        if (y + h <= b.minY + 1e-4 || y >= b.maxY - 1e-4) continue;

        const closestX = x < b.minX ? b.minX : x > b.maxX ? b.maxX : x;
        const closestZ = z < b.minZ ? b.minZ : z > b.maxZ ? b.maxZ : z;
        const dx = x - closestX;
        const dz = z - closestZ;
        const distSq = dx * dx + dz * dz;

        if (distSq >= r * r - 1e-6) continue;

        // Check step-up if moving onto a low obstacle.
        const stepDelta = b.maxY - y;
        if (stepDelta > 0 && stepDelta <= input.stepHeight && input.displacement.y <= 0.05) {
          if (this.canStandAt(x, b.maxY + 0.001, z, r, h, b)) {
            y = b.maxY;
            grounded = true;
            steppedUp = true;
            continue;
          }
        }

        if (distSq > 1e-9) {
          const dist = Math.sqrt(distSq);
          const push = r - dist;
          x += (dx / dist) * push;
          z += (dz / dist) * push;
        } else {
          // Capsule center is inside box XZ footprint: push out along minimum penetration axis.
          const penLeft = x - b.minX + r;
          const penRight = b.maxX - x + r;
          const penBack = z - b.minZ + r;
          const penFront = b.maxZ - z + r;
          const minPen = Math.min(penLeft, penRight, penBack, penFront);
          if (minPen === penLeft) x = b.minX - r;
          else if (minPen === penRight) x = b.maxX + r;
          else if (minPen === penBack) z = b.minZ - r;
          else z = b.maxZ + r;
        }
      }
    }

    // 2. Vertical resolution (ground & ceiling).
    const probeDist = input.displacement.y <= 0 ? input.snapToGround : 0;
    let bestGroundY = -Infinity;

    for (let i = 0; i < count; i++) {
      const b = boxes[i]!;
      const closestX = x < b.minX ? b.minX : x > b.maxX ? b.maxX : x;
      const closestZ = z < b.minZ ? b.minZ : z > b.maxZ ? b.maxZ : z;
      const dx = x - closestX;
      const dz = z - closestZ;
      if (dx * dx + dz * dz >= r * r - 1e-4) continue;

      // Landing / standing on top
      if (input.position.y >= b.maxY - input.stepHeight - 0.05 && y <= b.maxY + probeDist) {
        if (b.maxY > bestGroundY) {
          bestGroundY = b.maxY;
        }
      }

      // Ceiling hit
      if (input.displacement.y > 0 && input.position.y + h <= b.minY + 0.08 && y + h > b.minY) {
        y = b.minY - h;
        hitCeiling = true;
      }
    }

    if (bestGroundY > -Infinity && input.displacement.y <= 0.05) {
      y = bestGroundY;
      grounded = true;
    }

    this.resultPos.x = x;
    this.resultPos.y = y;
    this.resultPos.z = z;
    copy(this.resultNormal, UP);

    this.moveResult.grounded = grounded;
    this.moveResult.hitCeiling = hitCeiling;
    this.moveResult.steppedUp = steppedUp;
    return this.moveResult;
  }

  canStand(position: Vec3, radius: number, height: number): boolean {
    return this.canStandAt(position.x, position.y, position.z, radius, height, null);
  }

  private canStandAt(
    x: number,
    y: number,
    z: number,
    r: number,
    h: number,
    ignoreBox: BoxCollider | null,
  ): boolean {
    const boxes = this.boxes;
    for (let i = 0; i < boxes.length; i++) {
      const b = boxes[i]!;
      if (b === ignoreBox) continue;
      if (y + h <= b.minY + 1e-3 || y >= b.maxY - 1e-3) continue;
      const closestX = x < b.minX ? b.minX : x > b.maxX ? b.maxX : x;
      const closestZ = z < b.minZ ? b.minZ : z > b.maxZ ? b.maxZ : z;
      const dx = x - closestX;
      const dz = z - closestZ;
      if (dx * dx + dz * dz < r * r - 1e-4) return false;
    }
    return true;
  }

  /**
   * ENG-02: Checks if there is a mantleable ledge in front of `feetPos`
   * within `[minHeight, maxHeight]` (0.6 - 1.6 m) and writes the top landing spot to `outTarget`.
   */
  findMantleLedge(
    feetPos: Vec3,
    dirX: number,
    dirZ: number,
    radius: number,
    standHeight: number,
    minHeight: number,
    maxHeight: number,
    outTarget: Vec3,
  ): boolean {
    const reach = radius + 0.65;
    const probeX = feetPos.x + dirX * reach;
    const probeZ = feetPos.z + dirZ * reach;

    let bestY = -Infinity;
    let found = false;

    for (let i = 0; i < this.boxes.length; i++) {
      const b = this.boxes[i]!;
      if (!b.mantleable) continue;

      const ledgeRelY = b.maxY - feetPos.y;
      if (ledgeRelY < minHeight || ledgeRelY > maxHeight) continue;

      // Probe point must be over (or just inside) the box XZ bounds.
      if (
        probeX < b.minX - 0.1 ||
        probeX > b.maxX + 0.1 ||
        probeZ < b.minZ - 0.1 ||
        probeZ > b.maxZ + 0.1
      ) {
        continue;
      }

      // Place landing target slightly inside the ledge top so the player clears the edge cleanly.
      const landX = Math.max(b.minX + radius + 0.05, Math.min(b.maxX - radius - 0.05, probeX));
      const landZ = Math.max(b.minZ + radius + 0.05, Math.min(b.maxZ - radius - 0.05, probeZ));

      if (!this.canStandAt(landX, b.maxY + 0.02, landZ, radius, standHeight, b)) {
        continue;
      }

      if (b.maxY > bestY) {
        bestY = b.maxY;
        outTarget.x = landX;
        outTarget.y = b.maxY;
        outTarget.z = landZ;
        found = true;
      }
    }

    return found;
  }

  /**
   * Zero-allocation slab raycast for camera collision pull-in.
   * Returns hit distance in [0, maxDist], or maxDist if unobstructed.
   */
  raycast(
    ox: number,
    oy: number,
    oz: number,
    dx: number,
    dy: number,
    dz: number,
    maxDist: number,
  ): number {
    let closest = maxDist;
    const invX = Math.abs(dx) > 1e-8 ? 1 / dx : 1e8;
    const invY = Math.abs(dy) > 1e-8 ? 1 / dy : 1e8;
    const invZ = Math.abs(dz) > 1e-8 ? 1 / dz : 1e8;

    for (let i = 0; i < this.boxes.length; i++) {
      const b = this.boxes[i]!;
      const t1 = (b.minX - ox) * invX;
      const t2 = (b.maxX - ox) * invX;
      const t3 = (b.minY - oy) * invY;
      const t4 = (b.maxY - oy) * invY;
      const t5 = (b.minZ - oz) * invZ;
      const t6 = (b.maxZ - oz) * invZ;

      const tmin = Math.max(Math.min(t1, t2), Math.min(t3, t4), Math.min(t5, t6));
      const tmax = Math.min(Math.max(t1, t2), Math.max(t3, t4), Math.max(t5, t6));

      if (tmax >= 0 && tmin <= tmax && tmin >= 0 && tmin < closest) {
        closest = tmin;
      }
    }

    return closest;
  }
}
