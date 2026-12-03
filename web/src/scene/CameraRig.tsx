import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useRef } from "react";
import * as THREE from "three";
import { damp } from "../lib/easing";
import { useStore } from "../state/store";
import { cameraIntent, live } from "./shared";

export const CAMERA_DIR = new THREE.Vector3(-1, 0.92, 1).normalize();
const DISTANCE = 90;

interface ControlsLike {
  target: THREE.Vector3;
  addEventListener: (type: "start", fn: () => void) => void;
  removeEventListener: (type: "start", fn: () => void) => void;
  update: () => void;
}

/** World units that should fit across the screen in each view. */
const FIT = { founder: { w: 52, h: 28 }, investor: { w: 54, h: 30 } };
const PANEL_PX = 380;

/** Glides the orthographic camera to whatever the scene asks for; any user drag/zoom cancels it. */
export function CameraRig() {
  const camera = useThree((s) => s.camera) as THREE.OrthographicCamera;
  const controls = useThree((s) => s.controls) as unknown as ControlsLike | null;
  const size = useThree((s) => s.size);
  const view = useStore((s) => s.view);
  const panelOpen = useStore((s) => s.selection !== null);
  const offset = useRef(0);
  const placed = useRef(false);

  const fit = FIT[view];
  const usable = Math.max(400, size.width - (panelOpen && size.width > 900 ? PANEL_PX : 0));
  const baseZoom = Math.min(usable / fit.w, size.height / fit.h);

  useEffect(() => {
    if (!controls) return;
    const stop = () => {
      cameraIntent.steer = 0;
      cameraIntent.followTrain = 0;
    };
    controls.addEventListener("start", stop);
    return () => controls.removeEventListener("start", stop);
  }, [controls]);

  // Re-frame on view change and resize.
  useEffect(() => {
    if (view === "investor") {
      cameraIntent.zoomFactor = 1;
      cameraIntent.target.set(-1, 0, -4);
    }
    cameraIntent.steer = 2.5;
    cameraIntent.version++;
  }, [view, size.width, size.height, panelOpen]);

  useFrame((_, rawDt) => {
    if (!controls) return;
    const dt = Math.min(rawDt, 1 / 20);
    if (!placed.current) {
      placed.current = true;
      controls.target.copy(cameraIntent.target);
      camera.position.copy(cameraIntent.target).addScaledVector(CAMERA_DIR, DISTANCE);
      camera.zoom = baseZoom;
      camera.lookAt(controls.target);
      camera.updateProjectionMatrix();
    }
    if (cameraIntent.followTrain > 0) {
      cameraIntent.followTrain -= dt;
      cameraIntent.target.x = founderFocusX(live.trainX);
      cameraIntent.steer = Math.max(cameraIntent.steer, 0.6);
    }
    // Keep content centred in the space left of the side panel.
    const wantOffset = panelOpen && size.width > 900 ? PANEL_PX / 2 : 0;
    offset.current = damp(offset.current, wantOffset, 5, dt);
    camera.setViewOffset(size.width, size.height, offset.current, 0, size.width, size.height);

    if (cameraIntent.steer > 0) {
      cameraIntent.steer -= dt;
      const t = controls.target;
      const next = new THREE.Vector3(damp(t.x, cameraIntent.target.x, 3, dt), damp(t.y, cameraIntent.target.y, 3, dt), damp(t.z, cameraIntent.target.z, 3, dt));
      const delta = next.sub(t);
      t.add(delta);
      camera.position.add(delta);
      camera.zoom = damp(camera.zoom, baseZoom * cameraIntent.zoomFactor, 3, dt);
      camera.updateProjectionMatrix();
      controls.update();
    }
  });
  return null;
}

/** Where the founder view centres: just behind the train, within the island. */
export function founderFocusX(trainX: number): number {
  return Math.min(10, Math.max(-12, trainX - 3));
}
