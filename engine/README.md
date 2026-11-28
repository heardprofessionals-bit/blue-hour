# Blue Hour — Engine (M1 Greybox)

Vite + TypeScript + Three.js (ES modules) rendering and traversal layer for **Blue Hour**, wired directly to `../gameplay/src`.

## Prerequisites

- **Node.js** `^20.19.0` or `>=22.12.0`

## Setup & Commands

```bash
npm install
npm run dev      # Start local dev server (http://localhost:5173)
npm run build    # Type-check (tsc --noEmit) + production bundle
npm run preview  # Preview production build
```

`postinstall` runs `scripts/copy-decoders.mjs`, copying Three.js Draco and Basis/KTX2 decoders into `public/decoders/`.

## Controls

- `WASD`: Move
- `Mouse`: Look (Pointer Lock)
- `Space`: Jump (tap for short hop, hold for full height; 0.12 s coyote time, 0.1 s jump buffer)
- `Shift`: Sprint
- `RMB` (hold & release): Aim at highlighted zip anchor and pull (`Space` cancels mid-zip)
- `E`: Collect beacon / Deliver lantern at tower
- `R`: Reset to last checkpoint

## M1 Module Structure

- `src/engine/renderer.ts`: WebGL2 renderer with WebGPU capability detection, ACES Filmic tone mapping, soft shadows, resize handling, and procedural Blue Hour PMREM environment.
- `src/engine/assets.ts`: `AssetManager` with `GLTFLoader`, `DRACOLoader`, `KTX2Loader`, `MeshoptDecoder`, and `TextureLoader`.
- `src/engine/collisionWorld.ts`: Zero-allocation `BoxCollisionWorld` implementing `@gameplay/collision` (`CharacterCollisionWorld`), plus mantle ledge detection (`0.6–1.6 m`) and camera occlusion raycasts.
- `src/engine/camera.ts`: `ThirdPersonCamera` (2.8 m spring arm, 0.45 m right / 0.15 m up shoulder offset, 62°→70° sprint FOV, 80 ms / 120 ms lag, 0.25 m collision pull-in, 2° turn roll, 0.6 m sprint look-ahead).
- `src/engine/traversal.ts`: `TraversalSystem` wrapping `@gameplay/character` (`CharacterController`), automatic mantle (`0.35 s` warp, momentum preserved), and zip anchors (`~0.8 s` at 15 m, cancelable).
- `src/engine/level.ts`: Greybox 3-rooftop + tower route, mantle test wall, 5 zip anchors, 3 beacons, 2 checkpoints, courier + lantern rig.
- `src/engine/gameState.ts`: Checkpoints, 3 light charges, `<1 s` fall reset, route timer, idle lantern dimming, win/restart hooks (`GameHooks`).
- `src/engine/hud.ts`: FPS / frame ms / draw-call / triangle overlay, route timer, charges, prompts, and end-card.
