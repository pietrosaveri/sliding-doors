import { Bounds, useGLTF } from "@react-three/drei";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Suspense, useMemo } from "react";
import * as THREE from "three";
import { CAR_GAP, CAR_LENGTH, cloneCar, findMaterial, MODELS, type CarKind } from "../story/scene/assets";

/**
 * Our train seen from the side (the real Astra asset, orthographic). It faces right.
 *
 * - `fit="all"`: the whole train fits the box (progress bar).
 * - `fit="close"`: a big close-up: the loco's nose sits near the right edge,
 *   the rest of the train runs off the left edge, rails across the full width.
 */
const FULL: CarKind[] = ["train_loco", "train_wagon", "train_cargo"];
export const LOCO_ONLY: CarKind[] = ["train_loco"];

/** In close-up, how many metres of height the box shows (the train is ~0.75 m tall). */
const CLOSE_HEIGHT = 1.25;
export const OURS = { body: "#F2A03D", accent: "#F6C453" };

interface Props {
  cars?: CarKind[];
  rails?: boolean;
  bob?: boolean;
  fit?: "all" | "close";
  /** Close-up: where the loco's nose sits, as a fraction of the box width. */
  noseAt?: number;
  /** Metres to move the train back along the track in close-up. */
  setback?: number;
  colors?: { body: string; accent: string };
  className?: string;
  /**
   * Close-up only: 0–1, read every frame. 0 = nose at `noseAt`; 1 = the train has driven
   * on until the rear of the last car reaches `tailAt`, a fraction of the viewport width.
   */
  drive?: () => number;
  tailAt?: number;
}

export function TrainSide({ cars = FULL, rails = true, bob = true, fit = "all", noseAt = 0.86, setback = 0, colors = OURS, className, drive, tailAt }: Props) {
  return (
    <div className={className}>
      <Canvas orthographic camera={{ position: [20, 0.5, 0], zoom: 60, near: 0.1, far: 100 }} dpr={[1, 2]} gl={{ alpha: true }}>
        <hemisphereLight args={["#ffffff", "#c8c2b0", 1.7]} />
        <directionalLight position={[10, 8, -4]} intensity={1.4} />
        <Suspense fallback={null}>
          {fit === "all" ? (
            <Bounds fit clip margin={1.05}>
              <Train cars={cars} rails={rails} bob={bob} longRails={false} colors={colors} />
            </Bounds>
          ) : (
            <>
              <CloseUp noseAt={noseAt} />
              <Train cars={cars} rails={rails} bob={bob} longRails setback={setback} colors={colors} drive={drive} noseAt={noseAt} tailAt={tailAt} />
            </>
          )}
        </Suspense>
      </Canvas>
    </div>
  );
}

/** Fixed zoom from the box height; nose of the loco (at z = 0) placed at `noseAt` of the width. */
function CloseUp({ noseAt }: { noseAt: number }) {
  const { camera, size } = useThree();
  useFrame(() => {
    const cam = camera as THREE.OrthographicCamera;
    cam.zoom = size.height / CLOSE_HEIGHT;
    const shift = ((noseAt - 0.5) * size.width) / cam.zoom;
    // Screen right is -Z from this camera, so the centre sits behind the nose.
    cam.position.set(20, 0.45, shift);
    cam.lookAt(0, 0.45, shift);
    cam.updateProjectionMatrix();
  });
  return null;
}

function Train({
  cars,
  rails,
  bob,
  longRails,
  colors,
  drive,
  noseAt = 0.5,
  tailAt = 1,
  setback = 0,
}: {
  cars: CarKind[];
  rails: boolean;
  bob: boolean;
  longRails: boolean;
  setback?: number;
  colors: { body: string; accent: string };
  drive?: () => number;
  noseAt?: number;
  tailAt?: number;
}) {
  const { size } = useThree();
  const { scene } = useGLTF(MODELS.trains);
  const tracks = useGLTF(MODELS.tracks).scene;
  const built = useMemo(() => {
    const body = (findMaterial(scene, "Body") ?? new THREE.MeshStandardMaterial()).clone() as THREE.MeshStandardMaterial;
    const accent = (findMaterial(scene, "Accent") ?? new THREE.MeshStandardMaterial()).clone() as THREE.MeshStandardMaterial;
    body.color.set(colors.body);
    accent.color.set(colors.accent);
    const g = new THREE.Group();
    const train = new THREE.Group();
    g.add(train);
    // The loco's nose at z = 0, facing -Z (screen right from this camera); cars follow behind.
    let along = 0;
    for (const kind of cars) {
      const car = cloneCar(scene, kind, { body, accent });
      car.position.set(0, 0.14, along + CAR_LENGTH[kind] / 2);
      along += CAR_LENGTH[kind] + CAR_GAP;
      train.add(car);
    }
    if (rails) {
      const piece = tracks.getObjectByName("track_straight");
      const from = longRails ? -24 : -1.2;
      const to = longRails ? along + 24 : along + 1;
      for (let z = from; piece && z < to; z += 2) {
        const p = piece.clone(true);
        p.position.set(0, 0, z + 2);
        g.add(p);
      }
    }
    if (!longRails) g.position.z = -along / 2 + CAR_LENGTH[cars[0]!] / 2;
    return { g, train, along: along - CAR_GAP };
  }, [scene, tracks, cars, rails, longRails, colors.body, colors.accent]);

  useFrame(({ clock }) => {
    if (bob) built.train.position.y = Math.sin(clock.elapsedTime * 3) * 0.008;
    if (drive) {
      // Initially the tail is one train length behind the nose.
      const widthM = (size.width / size.height) * CLOSE_HEIGHT;
      const travel = (tailAt - noseAt) * widthM + built.along;
      // Screen right is -Z from this camera.
      built.train.position.z = setback - drive() * travel;
    } else {
      built.train.position.z = setback;
    }
  });

  return <primitive object={built.g} />;
}
