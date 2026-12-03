import { Html, RoundedBox } from "@react-three/drei";
import { useFrame, useThree } from "@react-three/fiber";
import { useMemo, useRef } from "react";
import * as THREE from "three";
import type { Killer, WhyNowVerdict } from "../../api/types";
import { killerLabel } from "../../lib/labels";
import { toThree, type Pose } from "../kit";
import { poseAtY, Y_PER_MONTH, type Lane, type Network } from "../layout";
import { frameAt, type Frame } from "../timeline";
import { COLORS, pieceGeometry, starGeometry } from "./placeholders";

/** Scroll position in screens, written by the page, smoothed here every frame. */
export const scroll = { target: 0, current: 0 };
/** DOM nodes the scene writes into without re-rendering React (month counter, chapter). */
export const hud: { month: HTMLElement | null } = { month: null };

const OURS = { body: "#F2A03D", accent: "#F6C453" };
const TWIN_BODY = "#6F79B8";
/** Twins' roof colours: cool and distinct, never the warm orange/yellow that marks our own train. */
const TWIN_ACCENTS = ["#E07A9B", "#5CB8B2", "#9B7FD4", "#6FA8DC", "#8CC66A", "#B48FB8", "#4E9C8F", "#8F9BD6"];
const STOPPED = { body: "#A3A6B4", accent: "#C9CBD3" };
const CAR_GAP = 1.78;

interface Props {
  net: Network;
  killers: Killer[];
  whyNow: WhyNowVerdict[];
}

export function StoryScene({ net, killers, whyNow }: Props) {
  const frame = useRef<Frame>(frameAt(0, net));
  const { camera } = useThree();

  useFrame((_, dt) => {
    scroll.current += (scroll.target - scroll.current) * (1 - Math.exp(-dt * 6));
    frame.current = frameAt(scroll.current, net);
    const f = frame.current;
    const [tx, , tz] = toThree(f.camera.x, f.camera.y);
    camera.position.set(tx, Math.sin(f.camera.pitch) * f.camera.distance, tz + Math.cos(f.camera.pitch) * f.camera.distance);
    camera.lookAt(tx, 0, tz);
    if (hud.month) {
      const text = f.chapter === "time" || f.chapter === "us" || f.chapter === "doors" ? `Month ${Math.round(f.month)}` : "";
      if (hud.month.textContent !== text) hud.month.textContent = text;
    }
  });

  const twins = net.lanes.filter((l) => l.kind === "twin");
  const killerOf = (twin: string) => killers.find((k) => k.twin === twin);

  return (
    <>
      <color attach="background" args={["#EEF1E8"]} />
      <fog attach="fog" args={["#EEF1E8", 40, 120]} />
      <hemisphereLight args={["#ffffff", "#b9c4a8", 1.4]} />
      <directionalLight position={[8, 18, 6]} intensity={1.6} />
      <Ground net={net} />
      <Tracks net={net} frame={frame} />
      <HomeStation y={net.startY + 1} />
      <Train lane={net.lanes.find((l) => l.kind === "ours")!} colors={OURS} hero wagons={1} frame={frame} y={(f) => f.ourY} />
      {twins.map((lane, i) => (
        <TwinTrain key={lane.id} lane={lane} accent={TWIN_ACCENTS[i % TWIN_ACCENTS.length]!} frame={frame} killer={killerOf(lane.label)} labelHeight={i % 2 === 0 ? 1.2 : 2.3} />
      ))}
      {net.lanes
        .filter((l) => l.kind === "future_win" || l.kind === "future_lose")
        .map((lane) => (
          <Train
            key={lane.id}
            lane={lane}
            colors={OURS}
            ghost
            dim={net.favoured !== "unclear" && !lane.kind.endsWith(net.favoured)}
            wagons={1}
            frame={frame}
            y={(f) => net.ourMonth * Y_PER_MONTH + f.futures * ((lane.endMonth ?? net.ourMonth + 24) - net.ourMonth) * Y_PER_MONTH}
            visible={(f) => f.futures > 0.05}
          >
            <Html center distanceFactor={14} position={lane.kind === "future_lose" ? [-1.4, 1.1, 0] : [1.4, 1.9, 0]} zIndexRange={[10, 0]}>
              <div className={`train-label future ${lane.kind}`}>
                <b>{lane.label}</b>
                <span>{lane.kind === "future_lose" ? `Stops around month ${lane.endMonth}` : "Keeps running"}</span>
              </div>
            </Html>
          </Train>
        ))}
      <Signals whyNow={whyNow} frame={frame} />
    </>
  );
}

/** Track pieces drop into place just ahead of the trains (and lift away when scrolling back). */
function Tracks({ net, frame }: { net: Network; frame: React.RefObject<Frame> }) {
  const refs = useRef<(THREE.Group | null)[]>([]);
  const shown = useRef<number[]>(net.pieces.map(() => 0));
  const material = useMemo(() => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8 }), []);
  useFrame((_, dt) => {
    const f = frame.current;
    net.pieces.forEach((p, i) => {
      const g = refs.current[i];
      if (!g) return;
      const want = p.y0 <= f.revealY(p.owner) ? 1 : 0;
      const s = (shown.current[i] = moveTowards(shown.current[i]!, want, dt * 3.5));
      g.visible = s > 0.001;
      const e = easeOutBack(s);
      g.position.y = (1 - e) * 1.2;
      g.scale.setScalar(0.6 + 0.4 * Math.min(1, e));
    });
  });
  return (
    <>
      {net.pieces.map((p, i) => {
        const [x, , z] = toThree(p.pose.x, p.pose.y);
        return (
          <group key={p.id} position={[x, 0, z]} rotation={[0, p.pose.heading, 0]} ref={(el) => void (refs.current[i] = el)} visible={false}>
            <mesh geometry={pieceGeometry(p.kind)} material={material} />
          </group>
        );
      })}
    </>
  );
}

function TwinTrain({ lane, accent, frame, killer, labelHeight }: { lane: Lane; accent: string; frame: React.RefObject<Frame>; killer?: Killer; labelHeight: number }) {
  const label = useRef<HTMLDivElement>(null);
  const curve = lane.curve!;
  const team = (month: number) => [...curve.points].reverse().find((p) => p.month <= month && p.teamSize !== null)?.teamSize ?? curve.points.find((p) => p.teamSize !== null)?.teamSize ?? 3;
  useFrame(() => {
    const f = frame.current;
    const el = label.current;
    if (!el) return;
    const stopped = lane.endMonth !== null && f.month >= lane.endMonth && f.chapter !== "idea" && f.chapter !== "hero";
    const point = [...curve.points].reverse().find((p) => p.month <= f.month);
    const html = stopped
      ? `<b>${esc(lane.label)}</b><span class="dead">Stopped${killer ? ` · ${esc(killerLabel(killer.category))}` : ""}</span>`
      : `<b>${esc(lane.label)}</b>${f.chapter === "time" && point?.tagline ? `<span>“${esc(point.tagline)}”</span>` : ""}`;
    if (el.innerHTML !== html) el.innerHTML = html;
    el.style.opacity = String(f.twinsVisible);
  });
  return (
    <Train
      lane={lane}
      colors={{ body: TWIN_BODY, accent }}
      wagons={(f) => Math.min(3, Math.max(1, Math.round(Math.log2(team(f.month)))))}
      frame={frame}
      y={(f) => f.twinY(lane.id, lane.endMonth)}
      visible={(f) => f.twinsVisible > 0.01}
      stoppedAt={lane.endMonth}
    >
      <Html center distanceFactor={14} position={[0, labelHeight, 0]} zIndexRange={[10, 0]}>
        <div className="train-label" ref={label} />
      </Html>
    </Train>
  );
}

interface TrainProps {
  lane: Lane;
  colors: { body: string; accent: string };
  frame: React.RefObject<Frame>;
  y: (f: Frame) => number;
  wagons: number | ((f: Frame) => number);
  hero?: boolean;
  ghost?: boolean;
  dim?: boolean;
  visible?: (f: Frame) => boolean;
  stoppedAt?: number | null;
  children?: React.ReactNode;
}

/** A locomotive and up to three wagons following the lane; cars past their end turn grey. */
function Train({ lane, colors, frame, y, wagons, hero, ghost, dim, visible, stoppedAt, children }: TrainProps) {
  const cars = useRef<(THREE.Group | null)[]>([]);
  const head = useRef<THREE.Group>(null);
  const mats = useMemo(() => {
    const opacity = ghost ? (dim ? 0.18 : 0.55) : 1;
    const mk = (c: string) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.65, transparent: Boolean(ghost), opacity });
    return { body: mk(colors.body), accent: mk(colors.accent), dark: mk("#2F355A"), cream: mk(COLORS.cream), gold: mk("#F2C14E") };
  }, [colors.body, colors.accent, ghost, dim]);
  const star = useMemo(() => starGeometry(), []);
  useFrame(() => {
    const f = frame.current;
    const show = visible ? visible(f) : true;
    const count = 1 + (typeof wagons === "function" ? wagons(f) : wagons);
    const stopped = stoppedAt != null && f.month >= stoppedAt && f.chapter !== "idea" && f.chapter !== "hero";
    mats.body.color.set(stopped ? STOPPED.body : colors.body);
    mats.accent.color.set(stopped ? STOPPED.accent : colors.accent);
    const frontY = y(f);
    cars.current.forEach((g, i) => {
      if (!g) return;
      g.visible = show && i < count;
      const pose: Pose = poseAtY(lane.path, frontY - i * CAR_GAP - 0.85);
      const [x, , z] = toThree(pose.x, pose.y, 0);
      g.position.set(x, 0.14, z);
      g.rotation.y = pose.heading;
    });
    if (head.current && cars.current[0]) head.current.position.copy(cars.current[0].position);
  });
  return (
    <>
      {[0, 1, 2, 3].map((i) => (
        <group key={i} ref={(el) => void (cars.current[i] = el)}>
          <Car mats={mats} loco={i === 0} cargo={hero && i === 1} />
          {hero && i === 0 && (
            <group position={[0, 0.62, 0.15]}>
              <mesh material={mats.cream}>
                <cylinderGeometry args={[0.2, 0.2, 0.03, 24]} />
              </mesh>
              <mesh geometry={star} material={mats.body} position={[0, 0.015, 0]} />
            </group>
          )}
        </group>
      ))}
      <group ref={head}>{children}</group>
    </>
  );
}

function Car({ mats, loco, cargo }: { mats: Record<"body" | "accent" | "dark" | "cream" | "gold", THREE.Material>; loco: boolean; cargo?: boolean }) {
  const length = loco ? 1.7 : 1.6;
  return (
    <group>
      <mesh material={mats.dark} position={[0, 0.05, 0]}>
        <boxGeometry args={[0.56, 0.1, length - 0.1]} />
      </mesh>
      {cargo ? (
        <>
          <RoundedBox args={[0.62, 0.26, length]} radius={0.06} position={[0, 0.23, 0]} material={mats.body} />
          {[-0.3, 0, 0.3].map((z) => (
            <mesh key={z} material={mats.gold} position={[0, 0.39, z]}>
              <cylinderGeometry args={[0.16, 0.16, 0.06, 12]} />
            </mesh>
          ))}
        </>
      ) : (
        <>
          <RoundedBox args={[0.62, 0.42, length]} radius={0.09} position={[0, 0.31, 0]} material={mats.body} />
          <RoundedBox args={[0.64, 0.08, length + 0.02]} radius={0.04} position={[0, 0.56, 0]} material={mats.accent} />
          <mesh material={mats.dark} position={[0, 0.34, 0]}>
            <boxGeometry args={[0.625, 0.14, length * 0.7]} />
          </mesh>
          {loco && (
            <mesh material={mats.dark} position={[0, 0.38, -length / 2 + 0.02]}>
              <boxGeometry args={[0.46, 0.18, 0.04]} />
            </mesh>
          )}
        </>
      )}
    </group>
  );
}

function HomeStation({ y }: { y: number }) {
  const [x, , z] = toThree(1.8, y);
  return (
    <group position={[x, 0, z]}>
      <mesh position={[-0.9, 0.09, 0]}>
        <boxGeometry args={[0.8, 0.18, 4]} />
        <meshStandardMaterial color={COLORS.cream} roughness={0.8} />
      </mesh>
      <mesh position={[0.15, 0.5, 0]}>
        <boxGeometry args={[1.1, 1.0, 2.6]} />
        <meshStandardMaterial color="#6F79B8" roughness={0.8} />
      </mesh>
      {/* Pitched roof: a triangular prism along the platform, overhanging both sides. */}
      <mesh position={[0.15, 1.0, 0]} rotation={[Math.PI / 2, 0, 0]} scale={[1, 1, 0.55]}>
        <cylinderGeometry args={[0.85, 0.85, 2.9, 3, 1, false, Math.PI]} />
        <meshStandardMaterial color="#F2A03D" roughness={0.8} flatShading />
      </mesh>
    </group>
  );
}

/** Why-now signals beside our line: green = the cause is gone, yellow = weaker, red = still around. */
function Signals({ whyNow, frame }: { whyNow: WhyNowVerdict[]; frame: React.RefObject<Frame> }) {
  const group = useRef<THREE.Group>(null);
  useFrame(() => {
    const f = frame.current;
    const show = f.chapter === "us" || f.chapter === "doors";
    if (group.current) group.current.scale.setScalar(moveTowards(group.current.scale.x, show ? 1 : 0.001, 0.08));
  });
  const color = { gone: "#3FA66B", weaker: "#F6C453", still_alive: "#D64545", unclear: "#9AA3AE" } as const;
  return (
    <group ref={group} scale={0.001}>
      {whyNow.map((v, i) => {
        const [x, , z] = toThree(0.95, -1.2 - i * 1.4);
        return (
          <group key={`${v.twin}-${v.category}`} position={[x, 0, z]}>
            <mesh position={[0, 0.45, 0]}>
              <cylinderGeometry args={[0.03, 0.03, 0.9, 8]} />
              <meshStandardMaterial color={COLORS.frame} />
            </mesh>
            <mesh position={[0, 0.95, 0]}>
              <cylinderGeometry args={[0.14, 0.14, 0.12, 16]} />
              <meshStandardMaterial color={color[v.verdict]} emissive={color[v.verdict]} emissiveIntensity={0.5} />
            </mesh>
          </group>
        );
      })}
    </group>
  );
}

/** Snowy-green ground and a few pines, kept away from every track. */
function Ground({ net }: { net: Network }) {
  const trees = useMemo(() => {
    const out: { x: number; y: number; s: number; autumn: boolean }[] = [];
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const lanes = net.lanes;
    const yMin = net.startY - 6;
    const yMax = net.horizonMonth * Y_PER_MONTH + 10;
    for (let i = 0; out.length < 70 && i < 2000; i++) {
      const x = (rnd() - 0.5) * 44;
      const y = yMin + rnd() * (yMax - yMin);
      const clear = lanes.every((l) => Math.abs(poseAtY(l.path, y).x - x) > 1.6 || y < l.path[0]!.y - 1 || y > l.path.at(-1)!.y + 1.5) && Math.abs(x) > 1.6;
      if (clear) out.push({ x, y, s: 0.7 + rnd() * 0.6, autumn: rnd() < 0.18 });
    }
    return out;
  }, [net]);
  const yMid = ((net.startY + net.horizonMonth * Y_PER_MONTH) / 2) * -1;
  return (
    <>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.01, yMid]}>
        <planeGeometry args={[80, net.horizonMonth * Y_PER_MONTH - net.startY + 60]} />
        <meshStandardMaterial color={COLORS.ground} roughness={1} />
      </mesh>
      {trees.map((t, i) => {
        const [x, , z] = toThree(t.x, t.y);
        return (
          <group key={i} position={[x, 0, z]} scale={t.s}>
            <mesh position={[0, 0.15, 0]}>
              <cylinderGeometry args={[0.06, 0.08, 0.3, 6]} />
              <meshStandardMaterial color={COLORS.sleeper} flatShading />
            </mesh>
            <mesh position={[0, 0.65, 0]}>
              <coneGeometry args={[0.42, 0.8, 7]} />
              <meshStandardMaterial color={t.autumn ? "#D9822B" : "#2F7D5B"} flatShading />
            </mesh>
            <mesh position={[0, 1.05, 0]}>
              <coneGeometry args={[0.28, 0.55, 7]} />
              <meshStandardMaterial color={t.autumn ? "#E39A48" : "#3B8F68"} flatShading />
            </mesh>
            <mesh position={[0, 1.27, 0]}>
              <coneGeometry args={[0.13, 0.18, 7]} />
              <meshStandardMaterial color={COLORS.snow} flatShading />
            </mesh>
          </group>
        );
      })}
    </>
  );
}

function moveTowards(v: number, target: number, step: number) {
  return v < target ? Math.min(target, v + step) : Math.max(target, v - step);
}

function easeOutBack(t: number) {
  const c = 1.4;
  return 1 + (c + 1) * (t - 1) ** 3 + c * (t - 1) ** 2;
}

function esc(s: string) {
  return s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
}
