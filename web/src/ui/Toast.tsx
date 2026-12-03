import { useEffect, useState } from "react";
import { useStore } from "../state/store";

/** One big, short-lived banner for the live moments of the demo. */
export function Toast() {
  const toast = useStore((s) => s.fx.toast);
  const [shown, setShown] = useState(toast);
  const [leaving, setLeaving] = useState(false);
  useEffect(() => {
    if (!toast) return;
    setShown(toast);
    setLeaving(false);
    const a = setTimeout(() => setLeaving(true), 3600);
    const b = setTimeout(() => setShown(null), 4100);
    return () => {
      clearTimeout(a);
      clearTimeout(b);
    };
  }, [toast]);
  if (!shown) return null;
  return (
    <div key={shown.key} className={`toast tone-${shown.tone} ${leaving ? "leaving" : ""}`}>
      <strong>{shown.title}</strong>
      {shown.detail && <span>{shown.detail}</span>}
    </div>
  );
}
