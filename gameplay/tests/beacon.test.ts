import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  BeaconLoop,
  vec3,
  type BeaconLoopEvent,
  type RouteDefinition,
} from "../src/index.js";

function createTestRoute(): RouteDefinition {
  return {
    initialCheckpointId: "start",
    checkpoints: [
      { id: "start", position: vec3(0, 0, 0), yaw: 0 },
      { id: "cp-1", position: vec3(20, 2, 0), yaw: 0 },
      { id: "cp-2", position: vec3(45, 5, 0), yaw: 0 },
    ],
    beacons: [
      { id: "b1", position: vec3(10, 0, 0), radius: 2, checkpointId: "cp-1", order: 0 },
      { id: "b2", position: vec3(30, 2, 0), radius: 2, checkpointId: "cp-2", order: 1 },
      { id: "b3", position: vec3(55, 8, 0), radius: 2, order: 2 },
    ],
    tower: { position: vec3(80, 4, 0), radius: 3 },
  };
}

describe("BeaconLoop (GP-01)", () => {
  it("collects beacons in order, unlocks checkpoints, and triggers tower win", () => {
    const events: BeaconLoopEvent[] = [];
    const loop = new BeaconLoop(createTestRoute(), {}, (e) => events.push(e));

    // Trying to collect b2 before b1 should be blocked
    loop.update(0.1, {
      playerPosition: vec3(30, 2, 0),
      horizontalSpeed: 5,
      grounded: true,
      interactPressed: true,
    });
    assert.equal(loop.beaconsCollected, 0);
    assert.equal(loop.lastPrompt?.reason, "wrong_order");

    // Collect b1 -> unlocks cp-1
    loop.update(0.1, {
      playerPosition: vec3(10, 0, 0),
      horizontalSpeed: 5,
      grounded: true,
      interactPressed: true,
    });
    assert.equal(loop.beaconsCollected, 1);
    assert.equal(loop.activeCheckpointId, "cp-1");

    // Collect b2 -> unlocks cp-2
    loop.update(0.1, {
      playerPosition: vec3(30, 2, 0),
      horizontalSpeed: 5,
      grounded: true,
      interactPressed: true,
    });
    assert.equal(loop.beaconsCollected, 2);
    assert.equal(loop.activeCheckpointId, "cp-2");

    // Tower before b3 should refuse
    loop.update(0.1, {
      playerPosition: vec3(80, 4, 0),
      horizontalSpeed: 5,
      grounded: true,
      interactPressed: true,
    });
    assert.equal(loop.phase, "running");
    assert.equal(loop.lastPrompt?.reason, "beacons_remaining");

    // Collect b3, then deliver at tower
    loop.update(0.1, {
      playerPosition: vec3(55, 8, 0),
      horizontalSpeed: 5,
      grounded: true,
      interactPressed: true,
    });
    loop.update(0.1, {
      playerPosition: vec3(80, 4, 0),
      horizontalSpeed: 5,
      grounded: true,
      interactPressed: true,
    });

    assert.equal(loop.phase, "won");
    assert.equal(loop.towerLit, true);
    assert.equal(loop.charges, 3);
    assert.ok(events.some((e) => e.type === "tower_delivered"));
  });

  it("costs 1 charge per fall/reset and transitions to lost on 3rd failure", () => {
    const events: BeaconLoopEvent[] = [];
    const loop = new BeaconLoop(createTestRoute(), { fallYThreshold: -10 }, (e) => events.push(e));

    // Advance to cp-1 first
    loop.update(0.1, {
      playerPosition: vec3(10, 0, 0),
      horizontalSpeed: 4,
      grounded: true,
      interactPressed: true,
    });

    // Fall 1 -> respawns at cp-1, 2 charges left
    const r1 = loop.update(0.1, {
      playerPosition: vec3(15, -15, 0),
      horizontalSpeed: 0,
      grounded: false,
      interactPressed: false,
    });
    assert.deepEqual(r1, vec3(20, 2, 0));
    assert.equal(loop.charges, 2);
    assert.equal(loop.falls, 1);
    assert.equal(loop.phase, "running");

    // Manual reset (R) -> respawns at cp-1, 1 charge left
    const r2 = loop.update(0.1, {
      playerPosition: vec3(22, 2, 0),
      horizontalSpeed: 0,
      grounded: true,
      interactPressed: false,
      resetPressed: true,
    });
    assert.deepEqual(r2, vec3(20, 2, 0));
    assert.equal(loop.charges, 1);
    assert.equal(loop.resets, 1);
    assert.equal(loop.phase, "running");

    // Fall 3 -> 0 charges left -> lost
    loop.update(0.1, {
      playerPosition: vec3(25, -15, 0),
      horizontalSpeed: 0,
      grounded: false,
      interactPressed: false,
    });
    assert.equal(loop.charges, 0);
    assert.equal(loop.phase, "lost");
    assert.ok(events.some((e) => e.type === "route_lost"));

    // Restart restores charges, beacons, and start checkpoint
    const startCp = loop.restartRoute();
    assert.equal(loop.phase, "running");
    assert.equal(loop.charges, 3);
    assert.equal(loop.beaconsCollected, 0);
    assert.equal(loop.activeCheckpointId, "start");
    assert.equal(startCp.id, "start");
  });

  it("dims lantern when standing still after grace period and recovers when moving", () => {
    const loop = new BeaconLoop(createTestRoute(), {
      idleGraceSeconds: 2.0,
      idleDimRate: 0.2,
      idleRecoveryRate: 1.0,
      maxIdleDim: 0.65,
    });

    // Stand still for 2.0s (grace period) -> no dim yet
    for (let i = 0; i < 20; i++) {
      loop.update(0.1, {
        playerPosition: vec3(0, 0, 0),
        horizontalSpeed: 0,
        grounded: true,
        interactPressed: false,
      });
    }
    assert.equal(loop.idleDim, 0);

    // Stand still 3 more seconds -> dims up to 0.6 (capped at 0.65)
    for (let i = 0; i < 30; i++) {
      loop.update(0.1, {
        playerPosition: vec3(0, 0, 0),
        horizontalSpeed: 0,
        grounded: true,
        interactPressed: false,
      });
    }
    assert.ok(loop.idleDim > 0.5 && loop.idleDim <= 0.65);

    // Move -> recovers quickly back to 0
    for (let i = 0; i < 10; i++) {
      loop.update(0.1, {
        playerPosition: vec3(2, 0, 0),
        horizontalSpeed: 5,
        grounded: true,
        interactPressed: false,
      });
    }
    assert.equal(loop.idleDim, 0);
  });
});
