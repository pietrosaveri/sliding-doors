import { Html } from "@react-three/drei";
import { createRef, type ReactNode } from "react";

/** Stable DOM layer for all in-world labels (a fixed portal target avoids re-creating label roots). */
export const labelLayer = createRef<HTMLDivElement>();

interface LabelProps {
  position: [number, number, number];
  children: ReactNode;
  className?: string;
  onClick?: () => void;
  title?: string;
}

/** A DOM label pinned above a point in the world (crisp text, no font downloads). */
export function Label({ position, children, className = "", onClick, title }: LabelProps) {
  return (
    <Html position={position} portal={labelLayer as React.RefObject<HTMLElement>} zIndexRange={[30, 0]} style={{ pointerEvents: "none" }}>
      <div
        className={`lbl ${onClick ? "lbl-click" : ""} ${className}`}
        title={title}
        onClick={
          onClick
            ? (e) => {
                e.stopPropagation();
                onClick();
              }
            : undefined
        }
      >
        {children}
      </div>
    </Html>
  );
}
