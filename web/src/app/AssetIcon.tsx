import { Bounds, useGLTF } from "@react-three/drei";
import { Canvas, useFrame } from "@react-three/fiber";
import { Suspense, useMemo, useRef } from "react";
import * as THREE from "three";
import { cloneAsset, MODELS } from "../story/scene/assets";

/** One small Astra asset, turning slowly: a quiet illustration next to a heading. */
export function AssetIcon({
  model,
  name,
  colors,
  className,
  from = [6, 4.5, 6],
  spin = 0.35,
}: {
  model: keyof typeof MODELS;
  name: string;
  colors?: Record<string, string>;
  className?: string;
  /** Where the camera looks from (flat things like the ticket read better from above). */
  from?: [number, number, number];
  /** Turning speed, radians a second. */
  spin?: number;
}) {
  return (
    <div className={`asset-icon ${className ?? ""}`} aria-hidden>
      <Canvas orthographic camera={{ position: from, zoom: 60, near: 0.1, far: 100 }} dpr={[1, 2]} gl={{ alpha: true }}>
        <hemisphereLight args={["#ffffff", "#c8c2b0", 1.7]} />
        <directionalLight position={[6, 10, 4]} intensity={1.3} />
        <Suspense fallback={null}>
          <Bounds fit clip observe margin={1.05}>
            <Turning model={model} name={name} colors={colors} spin={spin} />
          </Bounds>
        </Suspense>
      </Canvas>
    </div>
  );
}

function Turning({ model, name, colors, spin }: { model: keyof typeof MODELS; name: string; colors?: Record<string, string>; spin: number }) {
  const { scene } = useGLTF(MODELS[model]);
  const obj = useMemo(() => {
    const o = cloneAsset(scene, name, colors);
    // Centre it so it turns on the spot.
    const box = new THREE.Box3().setFromObject(o);
    const c = box.getCenter(new THREE.Vector3());
    o.position.set(-c.x, -box.min.y, -c.z);
    const g = new THREE.Group();
    g.add(o);
    return g;
  }, [scene, name, colors]);
  const ref = useRef<THREE.Group>(null);
  useFrame(({ clock }) => {
    // A slow sway rather than a full turn: the asset keeps facing the reader.
    if (ref.current) ref.current.rotation.y = Math.sin(clock.elapsedTime * spin) * 0.5;
  });
  return <group ref={ref}>{<primitive object={obj} />}</group>;
}
