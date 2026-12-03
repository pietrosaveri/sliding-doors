import { useEffect, useRef } from "react";
import { placeLabel, type LabelBox } from "./label-layout";
import * as THREE from "three";

/**
 * Bubbles are plain DOM (not drei <Html>, whose roots lose their content when
 * the scene re-renders or suspends). The 3D scene only places anchors; every
 * frame, the projector moves each bubble element to its anchor on screen.
 */
const anchors = new Map<string, THREE.Object3D>();
const elements = new Map<string, HTMLElement>();

/** An invisible point in the scene that a bubble sticks to. */
export function Anchor({ id, position = [0, 0, 0] }: { id: string; position?: [number, number, number] }) {
  const ref = useRef<THREE.Group>(null);
  useEffect(() => {
    const g = ref.current;
    if (!g) return;
    anchors.set(id, g);
    return () => void (anchors.get(id) === g && anchors.delete(id));
  }, [id]);
  return <group ref={ref} position={position} />;
}

/** The DOM side: call with the bubble's root element. */
export function registerBubble(id: string, el: HTMLElement | null) {
  if (el) elements.set(id, el);
  else elements.delete(id);
}

function shown(o: THREE.Object3D | null): boolean {
  for (let n: THREE.Object3D | null = o; n; n = n.parent) if (!n.visible) return false;
  return true;
}

/** Called from the scene's frame loop, after the camera moved: puts every anchored bubble on screen. */
export function projectBubbles(camera: THREE.Camera, width: number, height: number) {
  const occupied: LabelBox[] = [];
  for (const [id, el] of elements) {
    const a = anchors.get(id);
    if (!a || !shown(a)) {
      if (el.style.visibility !== "hidden") el.style.visibility = "hidden";
      continue;
    }
    a.updateWorldMatrix(true, false);
    v.setFromMatrixPosition(a.matrixWorld).project(camera);
    const x = ((v.x + 1) / 2) * width;
    const y = ((1 - v.y) / 2) * height;
    const placed = x >= 0 && x <= width && y >= 0 && y <= height
      ? placeLabel({ x, y, width: el.offsetWidth, height: el.offsetHeight }, occupied, width, height)
      : null;
    el.style.visibility = placed ? "visible" : "hidden";
    if (placed) {
      occupied.push(placed);
      el.style.transform = `translate(${placed.x.toFixed(1)}px, ${placed.y.toFixed(1)}px)`;
    }
  }
}

const v = new THREE.Vector3();
