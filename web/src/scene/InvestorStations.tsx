import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import type { Deal, Investor, MatchStatus } from "../api/types";
import { easeInOutCubic, easeOutCubic } from "../lib/easing";
import { euros } from "../lib/format";
import { STATUS_LABEL } from "../lib/labels";
import { investorStationXs, mrrToX, Z } from "../lib/layout";
import { investorColor } from "../lib/palette";
import { useStore } from "../state/store";
import { Coin, setCoinOpacity } from "./Coin";
import { Label } from "./Label";
import { Mat } from "./Mat";
import { BufferStop } from "./Stations";
import { Track } from "./Track";
import { useHover } from "./useHoverCursor";
import { live } from "./shared";

export interface StationInfo {
  investor: Investor;
  index: number;
  color: string;
  thresholdX: number;
  x: number;
  branch: THREE.Vector3[];
}

/** Where each investor's station, threshold flag and branch line go. */
export function useInvestorLayout(): StationInfo[] {
  const investors = useStore((s) => s.investors);
  return useMemo(() => {
    const thresholds = investors.map((i) => mrrToX(i.thesis.minMrr ?? 0));
    const xs = investorStationXs(thresholds);
    return investors.map((investor, index) => {
      const x = xs[index]!;
      return {
        investor,
        index,
        color: investorColor(index),
        thresholdX: thresholds[index]!,
        x,
        branch: [
          new THREE.Vector3(x - 7, 0, 0),
          new THREE.Vector3(x - 4.9, 0, 0.3),
          new THREE.Vector3(x - 2.8, 0, 2.3),
          new THREE.Vector3(x - 1.7, 0, 5),
          new THREE.Vector3(x - 1.6, 0, Z.investorStation + 0.4),
        ],
      };
    });
  }, [investors]);
}

export function InvestorStations({ layout }: { layout: StationInfo[] }) {
  const detail = useStore((s) => s.detail);
  const feeds = useStore((s) => s.feeds);
  if (!detail) return null;
  return (
    <group>
      {layout.map((info) => {
        const match = detail.matches.find((m) => m.investorId === info.investor.id);
        const feedItem = feeds[info.investor.id]?.find((f) => f.profile.startupId === detail.id);
        const status: MatchStatus = feedItem?.status ?? match?.status ?? "none";
        const lit = (match?.matches ?? feedItem?.check.matches ?? false) || (status !== "none" && status !== "declined");
        const deal = [...detail.deals].reverse().find((d) => d.recipients.some((r) => r.investorId === info.investor.id)) ?? null;
        return <InvestorStation key={info.investor.id} info={info} status={status} lit={lit} deal={deal} />;
      })}
    </group>
  );
}

function InvestorStation({ info, status, lit, deal }: { info: StationInfo; status: MatchStatus; lit: boolean; deal: Deal | null }) {
  const { investor, color, x, thresholdX } = info;
  const select = useStore((s) => s.select);
  const bellAt = useStore((s) => s.fx.bells[investor.id]);
  const { bind, hovered } = useHover();
  const bulb = useRef<THREE.MeshStandardMaterial>(null);
  const bell = useRef<THREE.Group>(null);
  const rings = useRef<(THREE.Mesh | null)[]>([]);
  const building = useRef<THREE.Group>(null);
  const [ringing, setRinging] = useState(false);

  useEffect(() => {
    if (!bellAt) return;
    setRinging(true);
    const id = setTimeout(() => setRinging(false), 3200);
    return () => clearTimeout(id);
  }, [bellAt]);

  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    const since = bellAt ? (performance.now() - bellAt) / 1000 : Infinity;
    const ring = since < 3 ? 1 - since / 3 : 0;
    if (bulb.current) bulb.current.emissiveIntensity = lit ? 1.1 + Math.sin(t * 3) * 0.2 + ring * 2.5 * (0.5 + 0.5 * Math.sin(since * 25)) : 0.03;
    if (bell.current) bell.current.rotation.x = Math.sin(since * 18) * 0.6 * ring;
    rings.current.forEach((m, i) => {
      if (!m) return;
      const local = since - i * 0.45;
      const on = local > 0 && local < 1.6;
      m.visible = on;
      if (!on) return;
      const k = easeOutCubic(local / 1.6);
      m.scale.setScalar(1 + k * 5);
      (m.material as THREE.MeshBasicMaterial).opacity = 0.7 * (1 - k);
    });
    if (building.current) {
      const target = hovered ? 1.04 : 1;
      building.current.scale.y += (target - building.current.scale.y) * 0.15;
    }
  });

  const repaid = deal?.status === "repaid";
  const recipient = deal?.recipients.find((r) => r.investorId === investor.id);
  const investorShare = deal ? deal.recipients.filter((r) => r.investorId).reduce((s, r) => s + r.sharePct, 0) : 0;
  const portion = deal && recipient && investorShare > 0 ? Math.round(deal.repayment.cap * (recipient.sharePct / investorShare)) : 0;
  const progress = portion > 0 && recipient ? Math.min(1, recipient.received / portion) : 0;

  return (
    <group>
      {/* threshold line across the main track + flag */}
      <mesh position={[thresholdX, 0.075, 0]}>
        <boxGeometry args={[0.14, 0.03, 2.5]} />
        <Mat color={color} emissive={color} emissiveIntensity={lit ? 0.6 : 0.1} />
      </mesh>
      <group position={[thresholdX, 0, 3.0]}>
        <mesh position={[0, 0.7, 0]} castShadow>
          <cylinderGeometry args={[0.04, 0.05, 1.4, 5]} />
          <Mat color="#3a4652" />
        </mesh>
        <mesh position={[0.28, 1.25, 0]} castShadow>
          <boxGeometry args={[0.5, 0.32, 0.04]} />
          <Mat color={color} />
        </mesh>
        <Label position={[0, 1.6, 0]} className="lbl-threshold" title={`${investor.name}'s thesis threshold`}>
          <span style={{ background: color }} />
          {euros(investor.thesis.minMrr ?? 0)}
        </Label>
      </group>

      {/* branch line: only when a deal exists */}
      {deal && <Branch points={info.branch} repaid={repaid} color={color} />}

      <group position={[x, 0, Z.investorStation]} {...bind} onClick={(e) => (e.stopPropagation(), select({ kind: "investor", investorId: investor.id }))}>
        <mesh position={[-0.4, 0.16, -0.6]} castShadow receiveShadow>
          <boxGeometry args={[0.9, 0.32, 3]} />
          <Mat color="#e6dcc3" />
        </mesh>
        <group ref={building} position={[1.0, 0, 0.5]}>
          <mesh position={[0, 0.8, 0]} castShadow receiveShadow>
            <boxGeometry args={[2.2, 1.6, 2]} />
            <Mat color="#f6efde" />
          </mesh>
          <mesh position={[0, 0.35, 0]}>
            <boxGeometry args={[2.24, 0.25, 2.04]} />
            <Mat color={color} />
          </mesh>
          <mesh position={[0, 2.1, 0]} rotation={[0, Math.PI / 4, 0]} scale={[1.75, 1, 1.6]} castShadow>
            <coneGeometry args={[1.05, 1.0, 4]} />
            <Mat color={color} />
          </mesh>
          {[-0.5, 0.5].map((zz) => (
            <mesh key={zz} position={[-1.11, 0.95, zz]}>
              <boxGeometry args={[0.04, 0.45, 0.4]} />
              <Mat color="#2d3e4f" emissive="#ffd27a" emissiveIntensity={lit ? 0.6 : 0.05} />
            </mesh>
          ))}
          {/* belfry */}
          <mesh position={[0, 2.75, 0]} castShadow>
            <boxGeometry args={[0.5, 0.1, 0.5]} />
            <Mat color="#7a5a43" />
          </mesh>
          <group ref={bell} position={[0, 3.15, 0]}>
            <mesh position={[0, -0.2, 0]} castShadow>
              <coneGeometry args={[0.2, 0.32, 7, 1, true]} />
              <meshStandardMaterial color="#f0c24a" metalness={0.6} roughness={0.3} side={THREE.DoubleSide} flatShading />
            </mesh>
          </group>
          <mesh position={[0, 3.12, 0]}>
            <boxGeometry args={[0.55, 0.06, 0.55]} />
            <Mat color="#7a5a43" />
          </mesh>
        </group>
        {/* lamp */}
        <mesh position={[0.2, 1, -1.9]} castShadow>
          <cylinderGeometry args={[0.05, 0.06, 2, 5]} />
          <Mat color="#3a4652" />
        </mesh>
        <mesh position={[0.2, 2.1, -1.9]}>
          <icosahedronGeometry args={[0.22, 0]} />
          <meshStandardMaterial ref={bulb} color={lit ? "#fff6d0" : "#c8ced6"} emissive={color} emissiveIntensity={0} flatShading />
        </mesh>
        {[0, 1, 2].map((i) => (
          <mesh key={i} ref={(m) => void (rings.current[i] = m)} position={[0.6, 0.06, 0]} rotation={[-Math.PI / 2, 0, 0]} visible={false}>
            <ringGeometry args={[0.9, 1.05, 32]} />
            <meshBasicMaterial color={color} transparent opacity={0} depthWrite={false} />
          </mesh>
        ))}
        <Label position={[1, 3.7, 0.5]} className={`lbl-investor ${lit ? "is-lit" : ""} ${ringing ? "is-ringing" : ""}`} onClick={() => select({ kind: "investor", investorId: investor.id })}>
          <span className="lbl-row">
            <span className="lbl-swatch" style={{ background: color }} />
            <strong>{investor.name}</strong>
          </span>
          <span className="lbl-sub">Thesis ≥ {euros(investor.thesis.minMrr ?? 0)} MRR</span>
          <span className={`badge badge-${status}`}>{STATUS_LABEL[status]}</span>
          {deal && recipient && (
            <span className="gauge" title="Repaid of this investor's cap">
              <span className="gauge-fill" style={{ width: `${progress * 100}%`, background: color }} />
              <span className="gauge-text">{repaid ? "Repaid ✓" : `${euros(recipient.received)} / ${euros(portion)}`}</span>
            </span>
          )}
        </Label>
      </group>
      <PayoutCoins info={info} />
    </group>
  );
}

function Branch({ points, repaid, color }: { points: THREE.Vector3[]; repaid: boolean; color: string }) {
  const g = useRef<THREE.Group>(null);
  const [fade, setFade] = useState(0);
  useEffect(() => {
    // Fade in when the deal opens; on repayment the branch decouples (slides away) and fades.
    const start = performance.now();
    const from = repaid ? 1 : 0;
    const to = repaid ? 0.22 : 1;
    let raf = 0;
    const tick = () => {
      const k = easeInOutCubic((performance.now() - start) / (repaid ? 1500 : 900));
      setFade(from + (to - from) * k);
      if (g.current && repaid) g.current.position.set(0.6 * k, 0, 0.9 * k);
      if (k < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [repaid]);
  return (
    <group ref={g}>
      <Track points={points} opacity={Math.max(0.01, fade)} railColor={repaid ? undefined : color} />
      <BufferStop x={points[points.length - 1]!.x} z={points[points.length - 1]!.z + 0.2} rotY={Math.PI / 2} />
    </group>
  );
}

const COIN_MS = 2100;

function PayoutCoins({ info }: { info: StationInfo }) {
  const payouts = useStore((s) => s.fx.payouts);
  const mine = payouts.filter((p) => p.investorId === info.investor.id);
  return (
    <group>
      {mine.map((p) => (
        <PayoutCoin key={p.key} info={info} at={p.at} amount={p.amount} />
      ))}
    </group>
  );
}

function PayoutCoin({ info, at, amount }: { info: StationInfo; at: number; amount: number }) {
  const g = useRef<THREE.Group>(null);
  const coin = useRef<THREE.Group>(null);
  const [alive, setAlive] = useState(true);
  const path = useRef<THREE.CatmullRomCurve3 | null>(null);
  useEffect(() => {
    const id = setTimeout(() => setAlive(false), Math.max(0, at + COIN_MS + 400 - performance.now()));
    return () => clearTimeout(id);
  }, [at]);
  useFrame(() => {
    const el = performance.now() - at;
    if (!g.current || !coin.current) return;
    if (!path.current) {
      const from = new THREE.Vector3(live.trainX - 1.3, 2.0, 0);
      const j = info.branch[0]!;
      const mid = from.clone().lerp(j, 0.5).setY(3.2);
      path.current = new THREE.CatmullRomCurve3([from, mid, j.clone().setY(0.7), ...info.branch.slice(1).map((p) => p.clone().setY(0.7))], false, "centripetal");
    }
    g.current.visible = el >= 0;
    if (el < 0) return;
    const k = easeInOutCubic(Math.min(1, el / COIN_MS));
    g.current.position.copy(path.current.getPointAt(k));
    coin.current.rotation.y = el / 110;
    const tail = el > COIN_MS ? 1 - Math.min(1, (el - COIN_MS) / 400) : 1;
    coin.current.scale.setScalar(Math.max(0.001, Math.min(1, el / 200) * tail * 1.25));
    setCoinOpacity(coin.current, tail);
  });
  if (!alive) return null;
  return (
    <group ref={g} visible={false}>
      <Coin ref={coin} />
      <Label position={[0, 0.7, 0]} className="lbl-coin lbl-coin-sm">
        +{euros(amount)}
      </Label>
    </group>
  );
}
