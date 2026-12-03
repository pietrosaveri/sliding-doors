import { forwardRef, useMemo } from "react";
import * as THREE from "three";
import { palette } from "../lib/palette";

const coinGeom = new THREE.CylinderGeometry(0.34, 0.34, 0.09, 14);
const rimGeom = new THREE.TorusGeometry(0.34, 0.035, 4, 14);
const coinMat = new THREE.MeshStandardMaterial({ color: palette.coin, metalness: 0.55, roughness: 0.3, emissive: "#a8741a", emissiveIntensity: 0.35, flatShading: true, transparent: true });
const rimMat = new THREE.MeshStandardMaterial({ color: "#e0a52c", metalness: 0.6, roughness: 0.3, flatShading: true, transparent: true });

/** A gold coin standing upright (spin it around y). Materials are cloned so each coin can fade. */
export const Coin = forwardRef<THREE.Group, { scale?: number }>(function Coin({ scale = 1 }, ref) {
  const mats = useMemo(() => [coinMat.clone(), rimMat.clone()] as const, []);
  return (
    <group ref={ref} scale={scale}>
      <mesh geometry={coinGeom} material={mats[0]} rotation={[Math.PI / 2, 0, 0]} castShadow />
      <mesh geometry={rimGeom} material={mats[1]} />
    </group>
  );
});

export function setCoinOpacity(g: THREE.Object3D, opacity: number): void {
  g.traverse((o) => {
    const m = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
    if (m) m.opacity = opacity;
  });
}
