import { useFrame } from "@react-three/fiber";
import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { easeOutBack, easeOutCubic } from "../lib/easing";
import { euros } from "../lib/format";
import { useStore } from "../state/store";
import { Coin, setCoinOpacity } from "./Coin";
import { Label } from "./Label";
import { live } from "./shared";

const LIFE = 2600;

/** A coin pops out of the train on every live sale. */
export function SaleFx() {
  const sales = useStore((s) => s.fx.sales);
  return (
    <group>
      {sales.map((s) => (
        <SaleCoin key={s.key} amount={s.amount} at={s.at} />
      ))}
    </group>
  );
}

function SaleCoin({ amount, at }: { amount: number; at: number }) {
  const g = useRef<THREE.Group>(null);
  const coin = useRef<THREE.Group>(null);
  const [alive, setAlive] = useState(true);
  useEffect(() => {
    const id = setTimeout(() => setAlive(false), Math.max(0, at + LIFE - performance.now()));
    return () => clearTimeout(id);
  }, [at]);
  useFrame(() => {
    const el = performance.now() - at;
    if (!g.current || !coin.current) return;
    const visible = el >= 0 && el < LIFE;
    g.current.visible = visible;
    if (!visible) return;
    const t = el / LIFE;
    const rise = easeOutBack(Math.min(1, el / 700));
    g.current.position.set(live.trainX - 1.3, 1.7 + rise * 1.8, 0);
    coin.current.rotation.y = el / 90;
    const s = Math.min(1, el / 250) * (t > 0.75 ? 1 - easeOutCubic((t - 0.75) / 0.25) : 1);
    coin.current.scale.setScalar(Math.max(0.001, s * 1.4));
    setCoinOpacity(coin.current, s);
  });
  if (!alive) return null;
  return (
    <group ref={g} visible={false}>
      <Coin ref={coin} />
      <Label position={[0, 0.9, 0]} className="lbl-coin">
        +{euros(amount)}
      </Label>
    </group>
  );
}
