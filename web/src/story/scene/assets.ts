import { useGLTF } from "@react-three/drei";
import * as THREE from "three";
import type { PieceKind } from "../kit";

/**
 * The Astra assets (design/astra-prompts.md). Each asset is a root object found
 * by name; materials are shared by name across assets, so we recolour by name.
 */
export const MODELS = {
  tracks: "/models/tracks.glb",
  trains: "/models/trains.glb",
  tickets: "/models/tickets.glb",
  stations: "/models/stations.glb",
  nature: "/models/nature.glb",
  props: "/models/props.glb",
} as const;

for (const url of Object.values(MODELS)) useGLTF.preload(url);

export interface KitPart {
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
  /** The mesh's transform relative to the piece's origin. */
  matrix: THREE.Matrix4;
}

/** Every mesh of an asset with its transform relative to the asset's origin (the root's own placement is dropped). */
export function partsOf(root: THREE.Object3D): KitPart[] {
  const copy = root.clone(true);
  copy.position.set(0, 0, 0);
  copy.rotation.set(0, 0, 0);
  copy.updateMatrixWorld(true);
  const parts: KitPart[] = [];
  copy.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    const materials = Array.isArray(m.material) ? m.material : [m.material];
    for (const material of materials) parts.push({ geometry: m.geometry, material, matrix: m.matrixWorld.clone() });
  });
  return parts;
}

export function useTrackKit(): Map<PieceKind, KitPart[]> {
  const gltf = useGLTF(MODELS.tracks);
  const kinds: PieceKind[] = ["track_straight", "track_straight_short", "track_straight_sync", "track_curve_left", "track_curve_right", "track_switch_left", "track_switch_right", "track_end"];
  const kit = new Map<PieceKind, KitPart[]>();
  for (const k of kinds) {
    const root = gltf.scene.getObjectByName(k);
    if (root) kit.set(k, partsOf(root));
  }
  return kit;
}

export type CarKind = "train_loco" | "train_wagon" | "train_cargo";
export const CAR_LENGTH: Record<CarKind, number> = { train_loco: 1.7, train_wagon: 1.6, train_cargo: 1.6 };
export const CAR_GAP = 0.12;

/**
 * A train car with its own Body and Accent materials (so each train can be
 * recoloured). The coin heap is hidden: coins are drawn per revenue instead.
 */
export function cloneCar(scene: THREE.Object3D, kind: CarKind, mats: { body: THREE.Material; accent: THREE.Material }): THREE.Object3D {
  const src = scene.getObjectByName(kind);
  if (!src) return new THREE.Group();
  const car = src.clone(true);
  car.position.set(0, 0, 0);
  car.rotation.set(0, 0, 0);
  car.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    if (o.name.startsWith("Cargo")) o.visible = false;
    const swap = (mat: THREE.Material) => (mat.name === "Body" ? mats.body : mat.name === "Accent" ? mats.accent : mat);
    m.material = Array.isArray(m.material) ? m.material.map(swap) : swap(m.material);
  });
  return car;
}

export function findMaterial(scene: THREE.Object3D, name: string): THREE.Material | null {
  let found: THREE.Material | null = null;
  scene.traverse((o) => {
    const m = o as THREE.Mesh;
    if (found || !m.isMesh) return;
    for (const mat of Array.isArray(m.material) ? m.material : [m.material]) if (mat.name === name) found = mat;
  });
  return found;
}

/**
 * A copy of an asset placed at the origin. Materials named in `colors` get
 * their own copy with that colour (the rest stay shared with the source).
 */
export function cloneAsset(scene: THREE.Object3D, name: string, colors: Record<string, string> = {}, emissive: Record<string, number> = {}): THREE.Object3D {
  const src = scene.getObjectByName(name);
  if (!src) return new THREE.Group();
  const copy = src.clone(true);
  copy.position.set(0, 0, 0);
  copy.rotation.set(0, 0, 0);
  const own = new Map<THREE.Material, THREE.Material>();
  copy.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    const swap = (mat: THREE.Material) => {
      if (!(mat.name in colors) && !(mat.name in emissive)) return mat;
      if (!own.has(mat)) {
        const c = mat.clone() as THREE.MeshStandardMaterial;
        if (colors[mat.name]) c.color.set(colors[mat.name]!);
        if (emissive[mat.name] !== undefined) {
          c.emissive.copy(c.color);
          c.emissiveIntensity = emissive[mat.name]!;
        }
        own.set(mat, c);
      }
      return own.get(mat)!;
    };
    m.material = Array.isArray(m.material) ? m.material.map(swap) : swap(m.material);
  });
  return copy;
}
