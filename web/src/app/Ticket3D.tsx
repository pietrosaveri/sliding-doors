import { useGLTF } from "@react-three/drei";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Suspense, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import * as THREE from "three";
import { cloneAsset, MODELS } from "../story/scene/assets";
import { useReveal } from "./kit";
import "./ticket3d.css";

/**
 * The Astra ticket (public/models/tickets.glb), drawn in 3D from above, with
 * the app writing on its blank Face and StubFace (design/tickets.md). The face
 * rectangles are measured on the model, so the text lands on the paper at any
 * size. The ticket slides and turns onto the table the first time it is on
 * screen; the writing appears once it has landed.
 */
export function Ticket3D({ invite, face, stub, label }: { invite: boolean; face: ReactNode; stub: ReactNode; label: string }) {
  const { scene } = useGLTF(MODELS.tickets);
  const name = invite ? "ticket_invite" : "ticket";
  const object = useMemo(() => cloneAsset(scene, name), [scene, name]);
  const layout = useMemo(() => measure(object), [object]);
  const r = useReveal<HTMLDivElement>();
  const [landed, setLanded] = useState(false);
  const reduce = typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  return (
    <div ref={r.ref} className={`ticket3d ${landed || reduce ? "landed" : ""}`} style={{ aspectRatio: `${layout.w} / ${layout.h}` }} role="img" aria-label={label}>
      <Canvas orthographic camera={{ position: [0, 20, 0], zoom: 50, near: 0.1, far: 100, up: [0, 0, -1] }} dpr={[1, 2]} gl={{ alpha: true }}>
        <hemisphereLight args={["#ffffff", "#c8c2b0", 1.8]} />
        <directionalLight position={[3, 10, 5]} intensity={1.1} />
        <Fit width={layout.w} />
        <Lands object={object} center={layout.center} go={r.shown || reduce} instant={reduce} onLanded={() => setLanded(true)} />
      </Canvas>
      <div className="ticket3d-face" style={rect(layout.face, layout)}>
        {face}
      </div>
      <div className="ticket3d-stub" style={rect(layout.stub, layout)}>
        {stub}
      </div>
    </div>
  );
}

/** Suspense wrapper: the model loads once and is shared with the story. */
export function Ticket3DCard(props: Parameters<typeof Ticket3D>[0]) {
  return (
    <Suspense fallback={<div className="ticket3d" style={{ aspectRatio: "2 / 1" }} />}>
      <Ticket3D {...props} />
    </Suspense>
  );
}

interface Box {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
}
interface Layout {
  w: number;
  h: number;
  center: THREE.Vector3;
  min: THREE.Vector3;
  face: Box;
  stub: Box;
}

/** The ticket's footprint seen from above, and where its blank Face and StubFace are. */
function measure(object: THREE.Object3D): Layout {
  object.updateMatrixWorld(true);
  const all = new THREE.Box3().setFromObject(object);
  const pad = 0.04;
  const min = all.min.clone().addScalar(-pad);
  const size = all.getSize(new THREE.Vector3()).addScalar(pad * 2);
  const part = (prefix: string): Box => {
    let found: THREE.Object3D | undefined;
    object.traverse((o) => {
      if (!found && o.name.startsWith(prefix) && !o.name.startsWith(`${prefix}F`)) found = o;
    });
    if (!found) return { x0: 0, z0: 0, x1: 0, z1: 0 };
    const b = new THREE.Box3().setFromObject(found);
    return { x0: b.min.x, z0: b.min.z, x1: b.max.x, z1: b.max.z };
  };
  return { w: size.x, h: size.z, center: all.getCenter(new THREE.Vector3()), min, face: part("Face"), stub: part("StubFace") };
}

function rect(b: Box, l: Layout): React.CSSProperties {
  return {
    left: `${((b.x0 - l.min.x) / l.w) * 100}%`,
    top: `${((b.z0 - l.min.z) / l.h) * 100}%`,
    width: `${((b.x1 - b.x0) / l.w) * 100}%`,
    height: `${((b.z1 - b.z0) / l.h) * 100}%`,
  };
}

/** Orthographic zoom so the ticket's width fills the canvas exactly. */
function Fit({ width }: { width: number }) {
  const { camera, size, invalidate } = useThree();
  useLayoutEffect(() => {
    const cam = camera as THREE.OrthographicCamera;
    cam.zoom = size.width / width;
    cam.lookAt(0, 0, 0);
    cam.updateProjectionMatrix();
    invalidate();
  }, [camera, size.width, width, invalidate]);
  return null;
}

function Lands({ object, center, go, instant, onLanded }: { object: THREE.Object3D; center: THREE.Vector3; go: boolean; instant: boolean; onLanded: () => void }) {
  const ref = useRef<THREE.Group>(null);
  const t0 = useRef<number | null>(null);
  const done = useRef(false);
  useFrame(({ clock }) => {
    const g = ref.current;
    if (!g || done.current) return;
    let e = 0;
    if (go) {
      t0.current ??= clock.elapsedTime;
      e = instant ? 1 : Math.min(1, (clock.elapsedTime - t0.current) / 0.9);
      e = 1 - (1 - e) ** 3;
    }
    // From below the edge, turned and smaller, onto the table.
    g.position.set(0, 0, (1 - e) * 4);
    g.rotation.set(0, (1 - e) * 0.35, 0);
    g.scale.setScalar(0.85 + 0.15 * e);
    if (e >= 1) {
      done.current = true;
      onLanded();
    }
  });
  return (
    <group ref={ref}>
      <primitive object={object} position={[-center.x, -center.y, -center.z]} />
    </group>
  );
}
