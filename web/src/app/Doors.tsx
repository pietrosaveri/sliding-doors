import { useEffect } from "react";
import { create } from "zustand";
import "./doors.css";

/**
 * The page transition: two train doors slide shut over the current page, the
 * route changes behind them, and they slide open on the next page.
 */
type Phase = "idle" | "closing" | "closed" | "opening";

/** The doors take the colours of the train of whoever is boarding: founders orange, investors slate and gold. */
export type DoorLook = "startup" | "investor";

export const useDoors = create<{ phase: Phase; sign: string; look: DoorLook; through: (sign: string, change: () => void, look?: DoorLook) => void }>((set) => ({
  phase: "idle",
  sign: "",
  look: "startup",
  through: (sign, change, look = "startup") => {
    set({ phase: "closing", sign, look });
    setTimeout(() => {
      set({ phase: "closed" });
      change();
      setTimeout(() => set({ phase: "opening" }), 650);
      setTimeout(() => set({ phase: "idle" }), 650 + 1100);
    }, 700);
  },
}));

export function Doors() {
  const phase = useDoors((s) => s.phase);
  const sign = useDoors((s) => s.sign);
  const look = useDoors((s) => s.look);
  useEffect(() => {
    document.body.style.overflow = phase === "idle" ? "" : "hidden";
  }, [phase]);
  if (phase === "idle") return null;
  return (
    <div className={`doors doors-${phase} doors-${look}`} aria-hidden>
      {(["left", "right"] as const).map((side) => (
        <div key={side} className={`leaf leaf-${side}`}>
          <div className="leaf-roof" />
          <div className="leaf-body">
            <div className="leaf-window" />
            <div className="leaf-door">
              <div className="leaf-door-window" />
            </div>
            <div className="leaf-stripe" />
          </div>
          <div className="leaf-base" />
        </div>
      ))}
      <div className="door-sign">{sign}</div>
    </div>
  );
}
