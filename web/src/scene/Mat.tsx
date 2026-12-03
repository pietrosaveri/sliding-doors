import type { ColorRepresentation } from "three";

interface MatProps {
  color: ColorRepresentation;
  emissive?: ColorRepresentation;
  emissiveIntensity?: number;
  opacity?: number;
}

/** Flat-shaded, matte material used for all low-poly geometry. */
export function Mat({ color, emissive, emissiveIntensity = 0, opacity = 1 }: MatProps) {
  return (
    <meshStandardMaterial
      color={color}
      flatShading
      roughness={0.92}
      metalness={0}
      emissive={emissive ?? "#000000"}
      emissiveIntensity={emissiveIntensity}
      transparent={opacity < 1}
      opacity={opacity}
      depthWrite={opacity >= 1}
    />
  );
}
