import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  evaluateChargeIntensityCurve,
  LANTERN_COLOR_HEX,
  LanternController,
  vec3,
  type LanternAudioCue,
  type LanternCollisionProbe,
} from "../src/index.js";

describe("LanternController (GP-02)", () => {
  it("scales intensity and pool radius legibly across charges and idle dim", () => {
    const c3 = evaluateChargeIntensityCurve(3, 3, 0.08);
    const c2 = evaluateChargeIntensityCurve(2, 3, 0.08);
    const c1 = evaluateChargeIntensityCurve(1, 3, 0.08);
    const c0 = evaluateChargeIntensityCurve(0, 3, 0.08);

    assert.equal(c3, 1);
    assert.ok(c3 > c2 && c2 > c1 && c1 > c0);
    assert.equal(c0, 0.08);

    const lantern = new LanternController();
    for (let i = 0; i < 60; i++) {
      lantern.update(1 / 60, {
        anchorPosition: vec3(0, 1.2, 0),
        yaw: 0,
        charges: 3,
        maxCharges: 3,
        idleDim: 0,
        rainIntensity: 0,
        windStrength: 0,
      });
    }
    const fullIntensity = lantern.intensity;
    const fullRadius = lantern.poolRadius;

    for (let i = 0; i < 90; i++) {
      lantern.update(1 / 60, {
        anchorPosition: vec3(0, 1.2, 0),
        yaw: 0,
        charges: 1,
        maxCharges: 3,
        idleDim: 0.65,
        rainIntensity: 0,
        windStrength: 0,
      });
    }
    assert.ok(lantern.intensity < fullIntensity * 0.5);
    assert.ok(lantern.poolRadius < fullRadius);
    assert.equal(lantern.getSnapshot().colorHex, LANTERN_COLOR_HEX);
  });

  it("pulls lantern inward when geometry blocks the handheld offset", () => {
    const blockingProbe: LanternCollisionProbe = {
      probe() {
        return { hit: true, distance: 0.25 };
      },
    };
    const lantern = new LanternController({ clipMargin: 0.15 }, blockingProbe);
    const anchor = vec3(0, 1.2, 0);

    for (let i = 0; i < 60; i++) {
      lantern.update(1 / 60, {
        anchorPosition: anchor,
        yaw: 0,
        charges: 3,
        maxCharges: 3,
        idleDim: 0,
        rainIntensity: 0,
        windStrength: 0,
      });
    }

    assert.equal(lantern.clipped, true);
    const dx = lantern.worldPosition.x - anchor.x;
    const dy = lantern.worldPosition.y - anchor.y;
    const dz = lantern.worldPosition.z - anchor.z;
    const dist = Math.hypot(dx, dy, dz);
    assert.ok(dist <= 0.11, `expected pulled-in distance <= 0.11, got ${dist}`);
  });

  it("emits audio cues for rain sizzle, low charge, and extinguish", () => {
    const cues: LanternAudioCue[] = [];
    const lantern = new LanternController({}, undefined, (cue) => cues.push(cue));

    lantern.update(0.1, {
      anchorPosition: vec3(0, 1.2, 0),
      yaw: 0,
      charges: 3,
      maxCharges: 3,
      idleDim: 0,
      rainIntensity: 0.8,
      windStrength: 0.9,
      isSheltered: false,
    });
    assert.ok(cues.some((c) => c.type === "lantern_ignite"));
    assert.ok(cues.some((c) => c.type === "lantern_rain_sizzle"));

    lantern.update(0.1, {
      anchorPosition: vec3(0, 1.2, 0),
      yaw: 0,
      charges: 1,
      maxCharges: 3,
      idleDim: 0,
      rainIntensity: 0,
      windStrength: 0,
      isSheltered: true,
    });
    assert.ok(cues.some((c) => c.type === "lantern_low_charge"));
    assert.equal(lantern.rainExposure, 0);

    lantern.update(0.1, {
      anchorPosition: vec3(0, 1.2, 0),
      yaw: 0,
      charges: 0,
      maxCharges: 3,
      idleDim: 0,
      rainIntensity: 0,
      windStrength: 0,
    });
    assert.ok(cues.some((c) => c.type === "lantern_extinguish"));
  });
});
