import * as THREE from 'three';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { KTX2Loader } from 'three/examples/jsm/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';

export class AssetManager {
  readonly gltfLoader: GLTFLoader;
  readonly textureLoader: THREE.TextureLoader;
  readonly ktx2Loader: KTX2Loader;
  private readonly dracoLoader: DRACOLoader;

  constructor(renderer: THREE.WebGLRenderer) {
    this.dracoLoader = new DRACOLoader();
    this.dracoLoader.setDecoderPath('./decoders/draco/');

    this.ktx2Loader = new KTX2Loader();
    this.ktx2Loader.setTranscoderPath('./decoders/basis/');
    this.ktx2Loader.detectSupport(renderer);

    this.gltfLoader = new GLTFLoader();
    this.gltfLoader.setDRACOLoader(this.dracoLoader);
    this.gltfLoader.setKTX2Loader(this.ktx2Loader);
    this.gltfLoader.setMeshoptDecoder(MeshoptDecoder);

    this.textureLoader = new THREE.TextureLoader();
  }

  loadGLTF(url: string): Promise<GLTF> {
    return this.gltfLoader.loadAsync(url);
  }

  loadTexture(url: string, srgb = true): Promise<THREE.Texture> {
    return this.textureLoader.loadAsync(url).then((tex) => {
      tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      return tex;
    });
  }

  loadKTX2(url: string): Promise<THREE.CompressedTexture> {
    return this.ktx2Loader.loadAsync(url);
  }

  dispose(): void {
    this.dracoLoader.dispose();
    this.ktx2Loader.dispose();
  }
}
