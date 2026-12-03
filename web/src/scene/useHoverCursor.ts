import { useCursor } from "@react-three/drei";
import { useState } from "react";
import type { ThreeEvent } from "@react-three/fiber";

/** Pointer cursor + hover flag for clickable meshes. */
export function useHover() {
  const [hovered, setHovered] = useState(false);
  useCursor(hovered);
  return {
    hovered,
    bind: {
      onPointerOver: (e: ThreeEvent<PointerEvent>) => {
        e.stopPropagation();
        setHovered(true);
      },
      onPointerOut: () => setHovered(false),
    },
  };
}
