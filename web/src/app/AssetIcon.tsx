import { Bounds, useGLTF } from "@react-three/drei";
import { Canvas } from "@react-three/fiber";
import { Suspense, useMemo } from "react";
import { cloneAsset, MODELS } from "../story/scene/assets";

/** One small Astra asset, framed from its front. */
export function AssetIcon({
  model,
  name,
  colors,
  className,
  from = [0, 0, 7],
}: {
  model: keyof typeof MODELS;
  name: string;
  colors?: Record<string, string>;
  className?: string;
  /** Where the camera looks from (flat things like the ticket read better from above). */
  from?: [number, number, number];
}) {
  return (
    <div className={`asset-icon ${className ?? ""}`} aria-hidden>
      <Canvas frameloop="demand" orthographic camera={{ position: from, zoom: 60, near: 0.1, far: 100 }} dpr={[1, 2]} gl={{ alpha: true }}>
        <hemisphereLight args={["#ffffff", "#c8c2b0", 1.7]} />
        <directionalLight position={[6, 10, 4]} intensity={1.3} />
        <Suspense fallback={null}>
          <Bounds fit clip observe margin={1.05}>
            <Model model={model} name={name} colors={colors} />
          </Bounds>
        </Suspense>
      </Canvas>
    </div>
  );
}

function Model({ model, name, colors }: { model: keyof typeof MODELS; name: string; colors?: Record<string, string> }) {
  const { scene } = useGLTF(MODELS[model]);
  const object = useMemo(() => cloneAsset(scene, name, colors), [scene, name, colors]);
  return <primitive object={object} />;
}
