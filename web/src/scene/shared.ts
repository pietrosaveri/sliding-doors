import * as THREE from "three";

/** Mutable per-frame state shared between scene components (not React state). */
export const live = {
  /** Current animated x of our train's front. */
  trainX: 0,
  trainSpeed: 0,
};

/** Camera intent: components ask the rig to glide somewhere; user input cancels it. */
export const cameraIntent = {
  target: new THREE.Vector3(),
  zoomFactor: 1,
  /** Seconds left to keep the rig steering (follow mode keeps the train in view). */
  steer: 0,
  followTrain: 0,
  version: 0,
};

export function focusCamera(x: number, z: number, opts: { zoomFactor?: number; followTrain?: number } = {}): void {
  cameraIntent.target.set(x, 0, z);
  if (opts.zoomFactor !== undefined) cameraIntent.zoomFactor = opts.zoomFactor;
  cameraIntent.steer = 2.5;
  cameraIntent.followTrain = opts.followTrain ?? 0;
  cameraIntent.version++;
}
