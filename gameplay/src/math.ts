/**
 * Small, allocation-friendly 3D math helpers.
 *
 * Conventions:
 * - Y is up.
 * - A yaw of 0 faces +Z. Forward = (sin(yaw), 0, cos(yaw)).
 * - Functions write into an `out` vector and return it, so hot paths can reuse storage.
 */

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export const ZERO: Readonly<Vec3> = Object.freeze({ x: 0, y: 0, z: 0 });
export const UP: Readonly<Vec3> = Object.freeze({ x: 0, y: 1, z: 0 });
export const DOWN: Readonly<Vec3> = Object.freeze({ x: 0, y: -1, z: 0 });

export const DEG2RAD = Math.PI / 180;
export const RAD2DEG = 180 / Math.PI;

export function vec3(x = 0, y = 0, z = 0): Vec3 {
  return { x, y, z };
}

export function set(out: Vec3, x: number, y: number, z: number): Vec3 {
  out.x = x;
  out.y = y;
  out.z = z;
  return out;
}

export function copy(out: Vec3, a: Vec3): Vec3 {
  out.x = a.x;
  out.y = a.y;
  out.z = a.z;
  return out;
}

export function clone(a: Vec3): Vec3 {
  return { x: a.x, y: a.y, z: a.z };
}

export function add(out: Vec3, a: Vec3, b: Vec3): Vec3 {
  out.x = a.x + b.x;
  out.y = a.y + b.y;
  out.z = a.z + b.z;
  return out;
}

export function sub(out: Vec3, a: Vec3, b: Vec3): Vec3 {
  out.x = a.x - b.x;
  out.y = a.y - b.y;
  out.z = a.z - b.z;
  return out;
}

export function scale(out: Vec3, a: Vec3, s: number): Vec3 {
  out.x = a.x * s;
  out.y = a.y * s;
  out.z = a.z * s;
  return out;
}

export function addScaled(out: Vec3, a: Vec3, b: Vec3, s: number): Vec3 {
  out.x = a.x + b.x * s;
  out.y = a.y + b.y * s;
  out.z = a.z + b.z * s;
  return out;
}

export function dot(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

export function cross(out: Vec3, a: Vec3, b: Vec3): Vec3 {
  const x = a.y * b.z - a.z * b.y;
  const y = a.z * b.x - a.x * b.z;
  const z = a.x * b.y - a.y * b.x;
  out.x = x;
  out.y = y;
  out.z = z;
  return out;
}

export function lengthSq(a: Vec3): number {
  return a.x * a.x + a.y * a.y + a.z * a.z;
}

export function length(a: Vec3): number {
  return Math.sqrt(lengthSq(a));
}

export function distanceSq(a: Vec3, b: Vec3): number {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  const dz = a.z - b.z;
  return dx * dx + dy * dy + dz * dz;
}

export function distance(a: Vec3, b: Vec3): number {
  return Math.sqrt(distanceSq(a, b));
}

/** Normalizes `a` into `out` and returns the original length. Zero-length input yields a zero vector. */
export function normalize(out: Vec3, a: Vec3): number {
  const len = length(a);
  if (len > 1e-9) {
    const inv = 1 / len;
    out.x = a.x * inv;
    out.y = a.y * inv;
    out.z = a.z * inv;
  } else {
    out.x = 0;
    out.y = 0;
    out.z = 0;
  }
  return len;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

export function clamp01(value: number): number {
  return clamp(value, 0, 1);
}

/** Moves a scalar toward a target by at most `maxDelta`. */
export function moveTowards(current: number, target: number, maxDelta: number): number {
  const diff = target - current;
  if (Math.abs(diff) <= maxDelta) return target;
  return current + Math.sign(diff) * maxDelta;
}

/** Framerate-independent exponential smoothing. `lambda` is the decay rate (higher = snappier). */
export function damp(current: number, target: number, lambda: number, dt: number): number {
  return lerp(current, target, 1 - Math.exp(-lambda * dt));
}

export function lerpVec3(out: Vec3, a: Vec3, b: Vec3, t: number): Vec3 {
  out.x = lerp(a.x, b.x, t);
  out.y = lerp(a.y, b.y, t);
  out.z = lerp(a.z, b.z, t);
  return out;
}

export function moveTowardsVec3(out: Vec3, current: Vec3, target: Vec3, maxDelta: number): Vec3 {
  const dx = target.x - current.x;
  const dy = target.y - current.y;
  const dz = target.z - current.z;
  const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
  if (dist <= maxDelta || dist < 1e-9) return copy(out, target);
  const s = maxDelta / dist;
  out.x = current.x + dx * s;
  out.y = current.y + dy * s;
  out.z = current.z + dz * s;
  return out;
}

export function clampLength(out: Vec3, v: Vec3, maxLength: number): Vec3 {
  const len = length(v);
  if (len > maxLength && len > 1e-9) {
    return scale(out, v, maxLength / len);
  }
  return copy(out, v);
}

/** Removes the component of `v` along `normal`. `normal` must be unit length. */
export function projectOnPlane(out: Vec3, v: Vec3, normal: Vec3): Vec3 {
  const d = dot(v, normal);
  out.x = v.x - normal.x * d;
  out.y = v.y - normal.y * d;
  out.z = v.z - normal.z * d;
  return out;
}

/** Reflects `v` about a unit `normal`. */
export function reflect(out: Vec3, v: Vec3, normal: Vec3): Vec3 {
  const d = 2 * dot(v, normal);
  out.x = v.x - normal.x * d;
  out.y = v.y - normal.y * d;
  out.z = v.z - normal.z * d;
  return out;
}

/** Yaw (radians) of a horizontal direction. Matches forward = (sin(yaw), 0, cos(yaw)). */
export function yawFromDirection(dir: Vec3): number {
  return Math.atan2(dir.x, dir.z);
}

export function directionFromYaw(out: Vec3, yaw: number): Vec3 {
  out.x = Math.sin(yaw);
  out.y = 0;
  out.z = Math.cos(yaw);
  return out;
}

export function rightFromYaw(out: Vec3, yaw: number): Vec3 {
  out.x = Math.cos(yaw);
  out.y = 0;
  out.z = -Math.sin(yaw);
  return out;
}

export function rotateY(out: Vec3, v: Vec3, angle: number): Vec3 {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  out.x = v.x * c + v.z * s;
  out.y = v.y;
  out.z = -v.x * s + v.z * c;
  return out;
}

/** Signed shortest angular delta from `from` to `to`, in (-PI, PI]. */
export function shortestAngle(from: number, to: number): number {
  let delta = (to - from) % (Math.PI * 2);
  if (delta > Math.PI) delta -= Math.PI * 2;
  if (delta < -Math.PI) delta += Math.PI * 2;
  return delta;
}

/** Rotates `current` toward `target` by at most `maxDelta` radians, taking the short way around. */
export function moveTowardsAngle(current: number, target: number, maxDelta: number): number {
  const delta = shortestAngle(current, target);
  if (Math.abs(delta) <= maxDelta) return target;
  return current + Math.sign(delta) * maxDelta;
}

/** Angle between two unit vectors, in radians. */
export function angleBetween(a: Vec3, b: Vec3): number {
  const d = clamp(dot(a, b), -1, 1);
  return Math.acos(d);
}

/**
 * Critically damped spring smoothing (Game Programming Gems 4, Unity-style).
 * Mutates `velocity.value`; returns the new value. Stable for large `dt`.
 */
export function smoothDamp(
  current: number,
  target: number,
  velocity: { value: number },
  smoothTime: number,
  dt: number,
  maxSpeed = Infinity,
): number {
  const st = Math.max(0.0001, smoothTime);
  const omega = 2 / st;
  const x = omega * dt;
  const exp = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);

  const originalTarget = target;
  let change = current - target;
  const maxChange = maxSpeed * st;
  change = clamp(change, -maxChange, maxChange);
  target = current - change;

  const temp = (velocity.value + omega * change) * dt;
  velocity.value = (velocity.value - omega * temp) * exp;
  let output = target + (change + temp) * exp;

  if (originalTarget - current > 0 === output > originalTarget) {
    output = originalTarget;
    velocity.value = 0;
  }
  return output;
}

/** Vector version of {@link smoothDamp}. `velocity` is mutated in place. */
export function smoothDampVec3(
  out: Vec3,
  current: Vec3,
  target: Vec3,
  velocity: Vec3,
  smoothTime: number,
  dt: number,
  maxSpeed = Infinity,
): Vec3 {
  const vx = { value: velocity.x };
  const vy = { value: velocity.y };
  const vz = { value: velocity.z };
  out.x = smoothDamp(current.x, target.x, vx, smoothTime, dt, maxSpeed);
  out.y = smoothDamp(current.y, target.y, vy, smoothTime, dt, maxSpeed);
  out.z = smoothDamp(current.z, target.z, vz, smoothTime, dt, maxSpeed);
  velocity.x = vx.value;
  velocity.y = vy.value;
  velocity.z = vz.value;
  return out;
}

export function degToRad(deg: number): number {
  return deg * DEG2RAD;
}

export function radToDeg(rad: number): number {
  return rad * RAD2DEG;
}
