import { OrbitControls } from "@react-three/drei";
import { Canvas } from "@react-three/fiber";
import { useMemo } from "react";
import * as THREE from "three";
import { useStore } from "../state/store";
import { CameraRig } from "./CameraRig";
import { FounderScene } from "./FounderScene";
import { Island, Islets } from "./Island";
import { NetworkMap } from "./NetworkMap";
import { Clouds, Props, Trees, type KeepOut } from "./Scenery";

export function World() {
  const view = useStore((s) => s.view);
  const select = useStore((s) => s.select);
  return (
    <Canvas
      className="world"
      shadows="percentage"
      orthographic
      dpr={[1, 2]}
      gl={{ antialias: true, alpha: true, powerPreference: "high-performance" }}
      camera={{ position: [-60, 55, 60], zoom: 20, near: 0.1, far: 400 }}
      onPointerMissed={() => select(null)}
    >
      <Lights />
      <OrbitControls
        makeDefault
        enableRotate={false}
        enableDamping
        dampingFactor={0.12}
        screenSpacePanning
        minZoom={8}
        maxZoom={90}
        mouseButtons={{ LEFT: THREE.MOUSE.PAN, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN }}
      />
      <CameraRig />
      <Island />
      <Islets />
      <Clouds />
      {view === "founder" ? <FounderScene /> : <InvestorScene />}
    </Canvas>
  );
}

function Lights() {
  return (
    <>
      <hemisphereLight args={["#fff4e0", "#4f7a62", 1.25]} />
      <ambientLight intensity={0.15} />
      <directionalLight
        position={[-22, 40, 18]}
        intensity={2.1}
        color="#fff1d6"
        castShadow
        shadow-mapSize={[4096, 4096]}
        shadow-bias={-0.0004}
        shadow-normalBias={0.03}
        shadow-camera-left={-62}
        shadow-camera-right={62}
        shadow-camera-top={50}
        shadow-camera-bottom={-50}
        shadow-camera-near={1}
        shadow-camera-far={140}
      />
    </>
  );
}

function InvestorScene() {
  const keepOut = useMemo<KeepOut>(() => (x, z) => z > -16 && z < 6 && x > -30 && x < 31, []);
  return (
    <group>
      <Trees keepOut={keepOut} seed={77} />
      <Props keepOut={keepOut} />
      <NetworkMap />
    </group>
  );
}
