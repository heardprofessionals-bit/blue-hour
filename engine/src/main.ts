import * as THREE from 'three';
import { clamp, vec3 } from '@gameplay/math.js';
import { AssetManager } from './engine/assets.js';
import { ThirdPersonCamera } from './engine/camera.js';
import { BoxCollisionWorld } from './engine/collisionWorld.js';
import { GameStateManager } from './engine/gameState.js';
import { HudOverlay } from './engine/hud.js';
import { buildGreyboxLevel } from './engine/level.js';
import { createEngineRenderer } from './engine/renderer.js';
import { TraversalSystem, type TraversalInput } from './engine/traversal.js';

const FIXED_DT = 1 / 60;

async function bootstrap(): Promise<void> {
  const container = document.getElementById('app')!;
  const aspect = (container.clientWidth || window.innerWidth) / Math.max(1, container.clientHeight || window.innerHeight);

  const tpCamera = new ThirdPersonCamera(aspect);
  const { renderer, scene, capabilities } = await createEngineRenderer(container, tpCamera.camera);
  const assets = new AssetManager(renderer);
  void assets; // Ready for M2 GLTF/KTX2 asset loading

  const world = new BoxCollisionWorld();
  const level = buildGreyboxLevel(scene, world);
  const traversal = new TraversalSystem(world);
  const gameState = new GameStateManager();

  const startSpawn = gameState.resetRoute(level);
  traversal.resetTo(startSpawn.spawn.x, startSpawn.spawn.y, startSpawn.spawn.z, startSpawn.yaw);
  tpCamera.snapTo(traversal.controller.position, startSpawn.yaw);

  // Input state (zero allocations per frame)
  const keys = new Set<string>();
  let jumpPressedQueue = false;
  let interactPressedQueue = false;
  let resetPressedQueue = false;
  let rmbHeld = false;
  let rmbReleasedQueue = false;

  const hud = new HudOverlay(() => {
    if (gameState.finished) {
      const cp = gameState.resetRoute(level);
      traversal.resetTo(cp.spawn.x, cp.spawn.y, cp.spawn.z, cp.yaw);
      tpCamera.snapTo(traversal.controller.position, cp.yaw);
    }
    hud.hideOverlay();
    renderer.domElement.requestPointerLock();
  });

  hud.showStartOverlay();

  document.addEventListener('pointerlockchange', () => {
    if (document.pointerLockElement !== renderer.domElement && !gameState.finished) {
      hud.showPauseOverlay();
    } else if (document.pointerLockElement === renderer.domElement) {
      hud.hideOverlay();
    }
  });

  window.addEventListener('keydown', (e) => {
    if (!keys.has(e.code)) {
      if (e.code === 'Space') jumpPressedQueue = true;
      if (e.code === 'KeyE') interactPressedQueue = true;
      if (e.code === 'KeyR') resetPressedQueue = true;
    }
    keys.add(e.code);
  });

  window.addEventListener('keyup', (e) => {
    keys.delete(e.code);
  });

  window.addEventListener('mousemove', (e) => {
    if (document.pointerLockElement === renderer.domElement) {
      tpCamera.addLookDelta(e.movementX, e.movementY);
    }
  });

  window.addEventListener('mousedown', (e) => {
    if (e.button === 2 && document.pointerLockElement === renderer.domElement) {
      rmbHeld = true;
    }
  });

  window.addEventListener('mouseup', (e) => {
    if (e.button === 2 && rmbHeld) {
      rmbHeld = false;
      rmbReleasedQueue = true;
    }
  });

  window.addEventListener('contextmenu', (e) => e.preventDefault());

  // Pre-allocated scratch structs for the 60 Hz fixed loop
  const camForwardVec3 = new THREE.Vector3();
  const traversalInput: TraversalInput = {
    moveX: 0,
    moveY: 0,
    jumpPressed: false,
    jumpHeld: false,
    crouchHeld: false,
    runHeld: false,
    aimZipHeld: false,
    aimZipReleased: false,
    cameraForward: vec3(0, 0, 1),
    cameraOrigin: vec3(0, 0, 0),
  };

  // Pre-allocated QA-01 perf hook (zero per-frame allocations)
  const perfMetrics = {
    drawCalls: 0,
    triangles: 0,
    fps: 60,
    cpuMs: 0,
    gpuMs: null as number | null,
    frameTimeP95Ms: 16.6,
  };
  const frameTimeRing = new Float64Array(60);
  const frameTimeSorted = new Float64Array(60);
  let frameRingIdx = 0;
  let frameRingCount = 0;

  (window as Window & { __BLUE_HOUR_PERF__?: () => typeof perfMetrics }).__BLUE_HOUR_PERF__ = () => {
    const n = frameRingCount;
    if (n > 0) {
      for (let i = 0; i < n; i++) frameTimeSorted[i] = frameTimeRing[i]!;
      frameTimeSorted.subarray(0, n).sort();
      perfMetrics.frameTimeP95Ms =
        Math.round(frameTimeSorted[Math.min(n - 1, Math.floor(n * 0.95))]! * 100) / 100;
    }
    return perfMetrics;
  };

  let accumulator = 0;
  let prevTime = performance.now() * 0.001;
  let elapsed = 0;

  const tick = (): void => {
    requestAnimationFrame(tick);

    const frameStartMs = performance.now();
    const now = frameStartMs * 0.001;
    const frameDt = clamp(now - prevTime, 0, 0.1);
    prevTime = now;
    elapsed += frameDt;

    const locked = document.pointerLockElement === renderer.domElement;

    if (locked && !gameState.finished) {
      accumulator += frameDt;

      // Update camera forward/origin once per frame before fixed steps
      tpCamera.camera.getWorldDirection(camForwardVec3);
      traversalInput.cameraForward.x = camForwardVec3.x;
      traversalInput.cameraForward.y = camForwardVec3.y;
      traversalInput.cameraForward.z = camForwardVec3.z;
      traversalInput.cameraOrigin.x = tpCamera.camera.position.x;
      traversalInput.cameraOrigin.y = tpCamera.camera.position.y;
      traversalInput.cameraOrigin.z = tpCamera.camera.position.z;

      while (accumulator >= FIXED_DT) {
        accumulator -= FIXED_DT;

        if (resetPressedQueue) {
          resetPressedQueue = false;
          const cp = gameState.getActiveCheckpoint(level);
          traversal.resetTo(cp.spawn.x, cp.spawn.y, cp.spawn.z, cp.yaw);
          tpCamera.snapTo(traversal.controller.position, cp.yaw);
          hud.triggerFlash();
        }

        const forward = (keys.has('KeyW') ? 1 : 0) - (keys.has('KeyS') ? 1 : 0);
        const strafe = (keys.has('KeyD') ? 1 : 0) - (keys.has('KeyA') ? 1 : 0);

        traversalInput.moveX = strafe;
        traversalInput.moveY = forward;
        traversalInput.jumpPressed = jumpPressedQueue;
        traversalInput.jumpHeld = keys.has('Space');
        traversalInput.runHeld = keys.has('ShiftLeft') || keys.has('ShiftRight');
        traversalInput.aimZipHeld = rmbHeld;
        traversalInput.aimZipReleased = rmbReleasedQueue;

        jumpPressedQueue = false;
        rmbReleasedQueue = false;

        traversal.update(FIXED_DT, traversalInput, tpCamera.yaw, world, level.zipAnchors);

        const interact = interactPressedQueue;
        interactPressedQueue = false;

        const gsResult = gameState.update(
          FIXED_DT,
          traversal.controller.position,
          traversal.controller.horizontalSpeed,
          interact,
          level,
        );

        if (gsResult.fullRestart) {
          const cp = gameState.resetRoute(level);
          traversal.resetTo(cp.spawn.x, cp.spawn.y, cp.spawn.z, cp.yaw);
          tpCamera.snapTo(traversal.controller.position, cp.yaw);
          hud.triggerFlash();
        } else if (gsResult.fallReset) {
          const cp = gameState.getActiveCheckpoint(level);
          traversal.resetTo(cp.spawn.x, cp.spawn.y, cp.spawn.z, cp.yaw);
          tpCamera.snapTo(traversal.controller.position, cp.yaw);
          hud.triggerFlash();
        } else if (gsResult.endCard) {
          document.exitPointerLock();
          hud.showEndCard(gsResult.endCard);
        }
      }
    } else {
      jumpPressedQueue = false;
      interactPressedQueue = false;
      resetPressedQueue = false;
      rmbReleasedQueue = false;
      accumulator = 0;
    }

    // Sync courier rig & camera
    const pos = traversal.controller.position;
    level.courierGroup.position.set(pos.x, pos.y, pos.z);
    level.courierGroup.rotation.y = traversal.controller.yaw;

    tpCamera.update(
      frameDt,
      pos,
      traversal.controller.velocity,
      traversal.controller.grounded,
      keys.has('ShiftLeft') || keys.has('ShiftRight'),
      world,
    );

    level.updateVisuals(
      elapsed,
      traversal.highlightedAnchor,
      traversal.activeAnchor,
      gameState.lanternIntensity,
    );

    renderer.render(scene, tpCamera.camera);

    let prompt: string | null = null;
    if (gameState.nearbyBeacon) {
      prompt = '[E] Collect Beacon';
    } else if (gameState.nearTowerGoal) {
      prompt = '[E] Deliver Lantern to Tower';
    } else if (traversal.highlightedAnchor) {
      prompt = '[Release RMB] Zip to Anchor';
    }

    const stateLabel =
      traversal.mode !== 'locomotion' ? traversal.mode : traversal.controller.state;

    hud.update(
      frameDt,
      renderer,
      capabilities,
      gameState.routeTimeSec,
      gameState.charges,
      gameState.beaconsCollected,
      level.beacons.length,
      gameState.activeCheckpointIndex,
      stateLabel,
      prompt,
    );

    const cpuMs = performance.now() - frameStartMs;
    perfMetrics.drawCalls = renderer.info.render.calls;
    perfMetrics.triangles = renderer.info.render.triangles;
    perfMetrics.fps = hud.displayedFps;
    perfMetrics.cpuMs = Math.round(cpuMs * 100) / 100;

    frameTimeRing[frameRingIdx] = frameDt * 1000;
    frameRingIdx = (frameRingIdx + 1) % 60;
    if (frameRingCount < 60) frameRingCount++;
  };

  requestAnimationFrame(tick);
}

void bootstrap();
