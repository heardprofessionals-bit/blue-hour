import * as THREE from 'three';
import type { Vec3 } from '@gameplay/math.js';
import type { BoxCollisionWorld } from './collisionWorld.js';
import type { ZipAnchor } from './traversal.js';

export interface CheckpointData {
  id: string;
  index: number;
  spawn: Vec3;
  yaw: number;
  mesh: THREE.Mesh;
}

export interface BeaconData {
  id: string;
  position: Vec3;
  collected: boolean;
  mesh: THREE.Mesh;
  light: THREE.PointLight;
}

export interface ZipAnchorVisual {
  anchor: ZipAnchor;
  mesh: THREE.Mesh;
  ring: THREE.Mesh;
}

export interface GreyboxLevel {
  spawn: Vec3;
  fallY: number;
  checkpoints: CheckpointData[];
  beacons: BeaconData[];
  zipAnchors: ZipAnchor[];
  zipVisuals: ZipAnchorVisual[];
  towerGoal: Vec3;
  towerLight: THREE.PointLight;
  towerSpireMat: THREE.MeshStandardMaterial;
  courierGroup: THREE.Group;
  lanternLight: THREE.PointLight;
  lanternMat: THREE.MeshStandardMaterial;
  zipLineMesh: THREE.Line;
  updateVisuals: (time: number, highlightedAnchor: ZipAnchor | null, activeAnchor: ZipAnchor | null, lanternIntensity: number) => void;
}

export function buildGreyboxLevel(scene: THREE.Scene, world: BoxCollisionWorld): GreyboxLevel {
  world.clear();

  // Blue-hour lighting: one low directional "sun below cloud" + cool hemisphere fill
  const hemiLight = new THREE.HemisphereLight('#4B6A9B', '#141B2D', 0.75);
  scene.add(hemiLight);

  const dirLight = new THREE.DirectionalLight('#FFB88C', 1.45);
  dirLight.position.set(-45, 28, -30);
  dirLight.castShadow = true;
  dirLight.shadow.mapSize.set(2048, 2048);
  dirLight.shadow.camera.near = 5;
  dirLight.shadow.camera.far = 260;
  const d = 110;
  dirLight.shadow.camera.left = -d;
  dirLight.shadow.camera.right = d;
  dirLight.shadow.camera.top = d;
  dirLight.shadow.camera.bottom = -d;
  dirLight.shadow.bias = -0.0005;
  scene.add(dirLight);

  // Materials (shared to keep draw calls & material count low)
  const roofMat = new THREE.MeshStandardMaterial({
    color: '#2E3440',
    roughness: 0.42,
    metalness: 0.1,
  });
  const wallMat = new THREE.MeshStandardMaterial({
    color: '#222834',
    roughness: 0.7,
    metalness: 0.08,
  });
  const propMat = new THREE.MeshStandardMaterial({
    color: '#3B4252',
    roughness: 0.55,
    metalness: 0.25,
  });
  const ledgeHighlightMat = new THREE.MeshStandardMaterial({
    color: '#4C566A',
    emissive: '#5CE1E6',
    emissiveIntensity: 0.14,
    roughness: 0.45,
  });
  const skylineMat = new THREE.MeshStandardMaterial({
    color: '#151D30',
    roughness: 0.85,
  });

  const addBlock = (
    minX: number,
    minY: number,
    minZ: number,
    maxX: number,
    maxY: number,
    maxZ: number,
    mat: THREE.Material,
    mantleable = true,
    tag?: string,
  ): THREE.Mesh => {
    const sx = maxX - minX;
    const sy = maxY - minY;
    const sz = maxZ - minZ;
    const geo = new THREE.BoxGeometry(sx, sy, sz);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set((minX + maxX) * 0.5, (minY + maxY) * 0.5, (minZ + maxZ) * 0.5);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    scene.add(mesh);
    world.addBox(minX, minY, minZ, maxX, maxY, maxZ, mantleable, tag);
    return mesh;
  };

  // --- ZONE 0: Start Roof (Courier's Nest) ---
  addBlock(-10, -8, -8, 10, 0, 12, roofMat, true, 'start-roof');
  // Mantle test wall (1.1 m high) on the left side for ENG-02 verification
  addBlock(-8, 0, 2, -4, 1.1, 7, ledgeHighlightMat, true, 'mantle-test-wall');
  // Silhouette AC unit on right
  addBlock(5.5, 0, 3, 8.5, 1.4, 6.5, propMat, true, 'ac-unit');

  // --- ZONE 1: Low Roofs (Beacon 1) ---
  addBlock(-9, -8, 15.5, 9, 0, 34, roofMat, true, 'roof-1a');
  addBlock(-6, 0, 22, -2.5, 1.0, 25, propMat, true, 'vent-1a');
  // Stepped roof 1B (+1.1 m, teaches mantle or jump)
  addBlock(-8, -8, 37.5, 8, 1.1, 56, roofMat, true, 'roof-1b');
  addBlock(-8, 1.1, 37.5, 8, 1.3, 38.2, ledgeHighlightMat, true, 'ledge-1b');

  // --- ZONE 2: Gap Chain (Beacon 2) ---
  addBlock(-7, -8, 60, 7, 2.2, 74, roofMat, true, 'roof-2a');
  addBlock(-7, 2.2, 60, 7, 2.4, 60.7, ledgeHighlightMat, true, 'ledge-2a');
  addBlock(3.5, 2.2, 65, 6.2, 3.6, 68, propMat, true, 'water-tank-2a');

  addBlock(-6, -8, 82, 6, 3.4, 98, roofMat, true, 'roof-2b');
  addBlock(-6, 3.4, 82, 6, 3.6, 82.7, ledgeHighlightMat, true, 'ledge-2b');

  // --- ZONE 3: Vertical Climb (Beacon 3) ---
  addBlock(-9, -8, 106, 3, 6.2, 122, roofMat, true, 'roof-3a');
  addBlock(-8, 6.2, 112, -5, 7.6, 116, propMat, true, 'stairwell-3a');

  addBlock(-2, -8, 128, 10, 9.6, 144, roofMat, true, 'roof-3b');
  addBlock(6, 9.6, 134, 9, 10.8, 137, propMat, true, 'antenna-base-3b');

  // --- TOWER SPRINT & GOAL ---
  addBlock(-8, -8, 152, 8, 7.0, 174, roofMat, true, 'tower-approach');
  addBlock(-6, -8, 177, 6, 6.5, 192, roofMat, true, 'tower-plinth');

  // Tower Spire (non-mantleable landmark)
  const towerSpireMat = new THREE.MeshStandardMaterial({
    color: '#222834',
    emissive: '#FF5C8A',
    emissiveIntensity: 0.2,
    roughness: 0.4,
  });
  addBlock(-3.5, 6.5, 187.5, 3.5, 24, 191.5, towerSpireMat, false, 'tower-spire');
  const towerLight = new THREE.PointLight('#FFB35C', 0.5, 28, 1.5);
  towerLight.position.set(0, 10, 185.5);
  scene.add(towerLight);

  // Distant skyline scenery (no collision)
  const skylineCoords: [number, number, number, number, number, number][] = [
    [-42, -30, 10, -24, 14, 35],
    [26, -30, 5, 48, 18, 30],
    [-48, -30, 55, -26, 22, 88],
    [24, -30, 62, 46, 12, 95],
    [-45, -30, 115, -25, 26, 155],
    [28, -30, 120, 52, 20, 165],
    [-25, -30, 200, 25, 34, 225],
  ];
  for (const [x1, y1, z1, x2, y2, z2] of skylineCoords) {
    const m = new THREE.Mesh(
      new THREE.BoxGeometry(x2 - x1, y2 - y1, z2 - z1),
      skylineMat,
    );
    m.position.set((x1 + x2) * 0.5, (y1 + y2) * 0.5, (z1 + z2) * 0.5);
    scene.add(m);
  }
  void wallMat;

  // --- CHECKPOINTS ---
  const checkpoints: CheckpointData[] = [];
  const cpSpecs: { id: string; x: number; y: number; z: number }[] = [
    { id: 'cp-start', x: 0, y: 0, z: 0 },
    { id: 'cp-1', x: 0, y: 1.1, z: 54 },
    { id: 'cp-2', x: 0, y: 3.4, z: 96 },
  ];
  const cpGeo = new THREE.CylinderGeometry(1.1, 1.1, 0.08, 24);
  cpSpecs.forEach((cp, index) => {
    const mat = new THREE.MeshStandardMaterial({
      color: '#5CE1E6',
      emissive: '#5CE1E6',
      emissiveIntensity: index === 0 ? 0.6 : 0.2,
      roughness: 0.3,
    });
    const mesh = new THREE.Mesh(cpGeo, mat);
    mesh.position.set(cp.x, cp.y + 0.04, cp.z);
    scene.add(mesh);
    checkpoints.push({
      id: cp.id,
      index,
      spawn: { x: cp.x, y: cp.y, z: cp.z },
      yaw: 0,
      mesh,
    });
  });

  // --- BEACONS ---
  const beacons: BeaconData[] = [];
  const beaconSpecs: { id: string; x: number; y: number; z: number }[] = [
    { id: 'beacon-1', x: 0, y: 1.1, z: 50.5 },
    { id: 'beacon-2', x: 0, y: 3.4, z: 92.5 },
    { id: 'beacon-3', x: 4, y: 9.6, z: 140 },
  ];
  const beaconGeo = new THREE.OctahedronGeometry(0.45, 0);
  for (const b of beaconSpecs) {
    const mat = new THREE.MeshStandardMaterial({
      color: '#FFB35C',
      emissive: '#FFB35C',
      emissiveIntensity: 1.6,
      roughness: 0.2,
    });
    const mesh = new THREE.Mesh(beaconGeo, mat);
    mesh.position.set(b.x, b.y + 1.25, b.z);
    scene.add(mesh);

    const light = new THREE.PointLight('#FFB35C', 2.4, 10, 1.5);
    light.position.copy(mesh.position);
    scene.add(light);

    beacons.push({
      id: b.id,
      position: { x: b.x, y: b.y + 1.25, z: b.z },
      collected: false,
      mesh,
      light,
    });
  }

  // --- 5 ZIP ANCHORS (ENG-03) ---
  const zipSpecs: { id: string; x: number; y: number; z: number; maxRange: number }[] = [
    { id: 'zip-1', x: 0, y: 3.2, z: 61.5, maxRange: 26 },
    { id: 'zip-2', x: 0, y: 4.4, z: 83.5, maxRange: 26 },
    { id: 'zip-3', x: -3, y: 7.4, z: 108, maxRange: 28 },
    { id: 'zip-4', x: 4, y: 10.8, z: 130, maxRange: 28 },
    { id: 'zip-5', x: 0, y: 8.2, z: 154, maxRange: 30 },
  ];
  const zipAnchors: ZipAnchor[] = [];
  const zipVisuals: ZipAnchorVisual[] = [];
  const anchorGeo = new THREE.SphereGeometry(0.28, 16, 12);
  const ringGeo = new THREE.TorusGeometry(0.55, 0.05, 8, 24);

  for (const zSpec of zipSpecs) {
    const anchor: ZipAnchor = {
      id: zSpec.id,
      position: { x: zSpec.x, y: zSpec.y, z: zSpec.z },
      maxRange: zSpec.maxRange,
    };
    zipAnchors.push(anchor);

    const mesh = new THREE.Mesh(
      anchorGeo,
      new THREE.MeshStandardMaterial({
        color: '#5CE1E6',
        emissive: '#5CE1E6',
        emissiveIntensity: 0.7,
      }),
    );
    mesh.position.set(zSpec.x, zSpec.y, zSpec.z);
    scene.add(mesh);

    const ring = new THREE.Mesh(
      ringGeo,
      new THREE.MeshBasicMaterial({ color: '#5CE1E6', transparent: true, opacity: 0.35 }),
    );
    ring.position.copy(mesh.position);
    scene.add(ring);

    zipVisuals.push({ anchor, mesh, ring });
  }

  // Zip tether line
  const zipLineGeo = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(),
    new THREE.Vector3(),
  ]);
  const zipLineMat = new THREE.LineBasicMaterial({ color: '#5CE1E6' });
  const zipLineMesh = new THREE.Line(zipLineGeo, zipLineMat);
  zipLineMesh.visible = false;
  zipLineMesh.frustumCulled = false;
  scene.add(zipLineMesh);

  // --- COURIER & LANTERN RIG ---
  const courierGroup = new THREE.Group();
  const bodyMesh = new THREE.Mesh(
    new THREE.CapsuleGeometry(0.32, 1.05, 8, 14),
    new THREE.MeshStandardMaterial({ color: '#1E293B', roughness: 0.6 }),
  );
  bodyMesh.position.y = 0.88;
  bodyMesh.castShadow = true;
  courierGroup.add(bodyMesh);

  const lanternMat = new THREE.MeshStandardMaterial({
    color: '#FFD9A0',
    emissive: '#FFD9A0',
    emissiveIntensity: 2.2,
    roughness: 0.15,
  });
  const lanternMesh = new THREE.Mesh(new THREE.SphereGeometry(0.14, 12, 10), lanternMat);
  lanternMesh.position.set(0.36, 1.05, 0.25);
  courierGroup.add(lanternMesh);

  const lanternLight = new THREE.PointLight('#FFD9A0', 3.5, 14, 1.4);
  lanternLight.position.copy(lanternMesh.position);
  courierGroup.add(lanternLight);

  scene.add(courierGroup);

  const updateVisuals = (
    time: number,
    highlightedAnchor: ZipAnchor | null,
    activeAnchor: ZipAnchor | null,
    lanternIntensity: number,
  ): void => {
    for (let i = 0; i < beacons.length; i++) {
      const b = beacons[i]!;
      if (!b.collected) {
        b.mesh.rotation.y = time * 1.4;
        b.mesh.position.y = b.position.y + Math.sin(time * 2.5 + i) * 0.12;
      }
    }

    for (let i = 0; i < zipVisuals.length; i++) {
      const zv = zipVisuals[i]!;
      const isAimed = highlightedAnchor === zv.anchor;
      const mat = zv.mesh.material as THREE.MeshStandardMaterial;
      const ringMat = zv.ring.material as THREE.MeshBasicMaterial;
      if (isAimed) {
        const pulse = 1 + Math.sin(time * 12) * 0.2;
        zv.ring.scale.setScalar(pulse);
        zv.ring.rotation.y = time * 4;
        mat.emissiveIntensity = 2.4;
        ringMat.opacity = 0.95;
      } else {
        zv.ring.scale.setScalar(1);
        zv.ring.rotation.y = time * 0.8;
        mat.emissiveIntensity = 0.6;
        ringMat.opacity = 0.3;
      }
    }

    if (activeAnchor) {
      zipLineMesh.visible = true;
      const posAttr = zipLineMesh.geometry.getAttribute('position') as THREE.BufferAttribute;
      posAttr.setXYZ(0, courierGroup.position.x, courierGroup.position.y + 1.2, courierGroup.position.z);
      posAttr.setXYZ(1, activeAnchor.position.x, activeAnchor.position.y, activeAnchor.position.z);
      posAttr.needsUpdate = true;
    } else {
      zipLineMesh.visible = false;
    }

    lanternLight.intensity = 3.5 * lanternIntensity;
    lanternMat.emissiveIntensity = 2.2 * lanternIntensity;
  };

  return {
    spawn: { x: 0, y: 0, z: 0 },
    fallY: -12,
    checkpoints,
    beacons,
    zipAnchors,
    zipVisuals,
    towerGoal: { x: 0, y: 6.5, z: 185 },
    towerLight,
    towerSpireMat,
    courierGroup,
    lanternLight,
    lanternMat,
    zipLineMesh,
    updateVisuals,
  };
}
