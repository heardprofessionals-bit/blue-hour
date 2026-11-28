import * as THREE from 'three';

export interface RendererCapabilities {
  backend: 'webgl2' | 'webgl';
  webgpuAvailable: boolean;
}

export interface EngineRenderer {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  capabilities: RendererCapabilities;
  dispose: () => void;
}

export async function detectWebGPU(): Promise<boolean> {
  try {
    const gpu = (navigator as Navigator & { gpu?: { requestAdapter: () => Promise<unknown> } }).gpu;
    if (!gpu) return false;
    const adapter = await gpu.requestAdapter();
    return adapter !== null;
  } catch {
    return false;
  }
}

function createBlueHourEnvironment(renderer: THREE.WebGLRenderer): THREE.Texture {
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();

  const envScene = new THREE.Scene();
  const skyGeo = new THREE.SphereGeometry(50, 24, 16);
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      topColor: { value: new THREE.Color('#1B2A4A') },
      horizonColor: { value: new THREE.Color('#4E364B') },
      bottomColor: { value: new THREE.Color('#131B2E') },
    },
    vertexShader: `
      varying vec3 vWorldPos;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform vec3 topColor;
      uniform vec3 horizonColor;
      uniform vec3 bottomColor;
      varying vec3 vWorldPos;
      void main() {
        float h = normalize(vWorldPos).y;
        vec3 col = h >= 0.0
          ? mix(horizonColor, topColor, pow(clamp(h, 0.0, 1.0), 0.55))
          : mix(horizonColor, bottomColor, pow(clamp(-h, 0.0, 1.0), 0.7));
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });

  envScene.add(new THREE.Mesh(skyGeo, skyMat));
  const envTarget = pmrem.fromScene(envScene, 0.04);

  skyGeo.dispose();
  skyMat.dispose();
  pmrem.dispose();

  return envTarget.texture;
}

export async function createEngineRenderer(
  container: HTMLElement,
  camera: THREE.PerspectiveCamera,
): Promise<EngineRenderer> {
  const webgpuAvailable = await detectWebGPU();

  const renderer = new THREE.WebGLRenderer({
    antialias: true,
    powerPreference: 'high-performance',
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(container.clientWidth || window.innerWidth, container.clientHeight || window.innerHeight);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.08;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#1B2A4A');
  scene.fog = new THREE.FogExp2('#1B2A4A', 0.0085);

  const envTex = createBlueHourEnvironment(renderer);
  scene.environment = envTex;
  scene.environmentIntensity = 0.85;

  const handleResize = (): void => {
    const width = container.clientWidth || window.innerWidth;
    const height = container.clientHeight || window.innerHeight;
    camera.aspect = width / Math.max(1, height);
    camera.updateProjectionMatrix();
    renderer.setSize(width, height);
  };

  window.addEventListener('resize', handleResize);
  handleResize();

  const capabilities: RendererCapabilities = {
    backend: renderer.capabilities.isWebGL2 ? 'webgl2' : 'webgl',
    webgpuAvailable,
  };

  return {
    renderer,
    scene,
    capabilities,
    dispose: () => {
      window.removeEventListener('resize', handleResize);
      envTex.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
}
