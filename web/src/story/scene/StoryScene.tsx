import { useGLTF } from "@react-three/drei";
import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import type { WhyNowVerdict } from "../../api/types";
import type { StoryData } from "../data";
import { offset, toThree, type Pose } from "../kit";
import { poseAtY, Y_PER_MONTH, type Lane, type Network } from "../layout";
import { MAX_COINS, ourCoins, twinCoins } from "../revenue";
import { frameAt, type Frame } from "../timeline";
import { CAR_GAP, CAR_LENGTH, cloneAsset, cloneCar, findMaterial, MODELS, useTrackKit, type CarKind } from "./assets";
import { Anchor, projectBubbles } from "./anchors";
import { useBubbles, useClock } from "./Bubble";

/** Scroll position in screens, written by the page, smoothed here every frame. */
export const scroll = { target: 0, current: 0 };
/** Screen pixels kept free on the left for the chapter cards. */
export const CARD_SPACE = 400;

const OURS = { body: "#F2A03D", accent: "#F6C453" };
const TWIN_BODY = "#6F79B8";
/** Twins' roof colours: cool and distinct, never the warm orange/yellow of our own train. */
export const TWIN_ACCENTS = ["#E07A9B", "#5CB8B2", "#9B7FD4", "#6FA8DC", "#8CC66A", "#B48FB8", "#4E9C8F", "#8F9BD6"];
const STOPPED = { body: "#A3A6B4", accent: "#C9CBD3" };
const RAIL_TOP = 0.14;

export function StoryScene({ net, data }: { net: Network; data: StoryData }) {
  // Load every model before anything mounts: if the scene suspended halfway, the bubbles mounted
  // so far would lose their content (drei Html roots can't survive a Suspense hide).
  useGLTF(MODELS.tracks);
  useGLTF(MODELS.trains);
  useGLTF(MODELS.stations);
  useGLTF(MODELS.nature);
  useGLTF(MODELS.props);
  const frame = useRef<Frame>(frameAt(0, net));
  const { camera, size } = useThree();
  const twins = net.lanes.filter((l) => l.kind === "twin");

  useFrame((_, dt) => {
    scroll.current += (scroll.target - scroll.current) * (1 - Math.exp(-dt * 6));
    frame.current = frameAt(scroll.current, net);
    const f = frame.current;
    // Fixed straight top view: x right, plan-forward = screen up. Content sits right of the chapter cards.
    const cam = camera as THREE.OrthographicCamera;
    const width = f.camera.width;
    const shift = (CARD_SPACE / 2 / size.width) * width;
    const [x, , z] = toThree(f.camera.x - shift, f.camera.y);
    cam.position.set(x, 80, z);
    cam.up.set(0, 0, -1);
    cam.lookAt(x, 0, z);
    cam.zoom = size.width / width;
    cam.updateProjectionMatrix();
    projectBubbles(cam, size.width, size.height);
    const clock = useClock.getState();
    const month = Math.round(f.month);
    if (clock.chapter !== f.chapter || clock.month !== month) useClock.setState({ chapter: f.chapter, month });
  });

  return (
    <>
      <color attach="background" args={["#E9EEDC"]} />
      <hemisphereLight args={["#ffffff", "#c8c2b0", 1.6]} />
      <directionalLight position={[-6, 20, 8]} intensity={1.5} />
      <Ground net={net} />
      <Tracks net={net} frame={frame} />
      <BufferStopAnchors net={net} />
      <HomeStation y={net.startY + 1} />
      <Train
        id="ours"
        lane={net.lanes.find((l) => l.kind === "ours")!}
        colors={OURS}
        emblem="hero"
        frame={frame}
        cars={() => ["train_loco", "train_cargo"]}
        y={(f) => f.ourY}
        coins={() => ourCoins(data.mrr)}
      />
      <Follow lane={net.lanes.find((l) => l.kind === "ours")!} frame={frame} y={(f) => f.ourY}>
        <Anchor id="ours" position={[0, 0.9, 0]} />
      </Follow>
      {twins.map((lane, i) => (
        <TwinTrain key={lane.id} lane={lane} index={i} frame={frame} />
      ))}
      {net.lanes
        .filter((l) => l.kind === "future_win" || l.kind === "future_lose")
        .map((lane) => (
          <Train
            key={lane.id}
            id={lane.id}
            lane={lane}
            colors={OURS}
            ghost={net.favoured !== "unclear" && !lane.kind.endsWith(net.favoured) ? 0.25 : 0.6}
            frame={frame}
            cars={() => ["train_loco", "train_cargo"]}
            y={(f) => net.ourMonth * Y_PER_MONTH + f.futures * ((lane.endMonth ?? net.ourMonth + 24) - net.ourMonth) * Y_PER_MONTH}
            visible={(f) => f.futures > 0.05}
            coins={(f) => (lane.kind === "future_win" ? Math.round(ourCoins(data.mrr) + f.futures * 10) : Math.round(ourCoins(data.mrr) * (1 - f.futures)))}
          />
        ))}
      {net.lanes
        .filter((l) => l.kind === "future_win" || l.kind === "future_lose")
        .map((lane) => (
          <Follow key={lane.id} lane={lane} frame={frame} y={(f) => net.ourMonth * Y_PER_MONTH + f.futures * ((lane.endMonth ?? net.ourMonth + 24) - net.ourMonth) * Y_PER_MONTH}>
            <Anchor id={lane.id} position={[lane.kind === "future_lose" ? -1.6 : 1.6, 0.9, 0]} />
          </Follow>
        ))}
      <Signals whyNow={data.whyNow} />
    </>
  );
}

// ---------------------------------------------------------------- tracks

/** Real kit pieces, instanced per piece kind and mesh. They drop into place just ahead of the trains. */
function Tracks({ net, frame }: { net: Network; frame: React.RefObject<Frame> }) {
  const kit = useTrackKit();
  const groups = useMemo(() => {
    const byKind = new Map<string, number[]>();
    net.pieces.forEach((p, i) => byKind.set(p.kind, [...(byKind.get(p.kind) ?? []), i]));
    return [...byKind.entries()].flatMap(([kind, idx]) => (kit.get(kind as never) ?? []).map((part) => ({ part, idx, mesh: new THREE.InstancedMesh(part.geometry, part.material, idx.length) })));
  }, [kit, net]);
  const shown = useRef<number[]>(net.pieces.map(() => 0));
  const tmp = useMemo(() => ({ m: new THREE.Matrix4(), q: new THREE.Quaternion(), s: new THREE.Vector3(), p: new THREE.Vector3(), y: new THREE.Vector3(0, 1, 0) }), []);

  useEffect(() => () => groups.forEach((g) => g.mesh.dispose()), [groups]);

  useFrame((_, dt) => {
    const f = frame.current;
    net.pieces.forEach((p, i) => {
      const want = p.y0 <= f.revealY(p.owner) ? 1 : 0;
      shown.current[i] = moveTowards(shown.current[i]!, want, dt * 3.5);
    });
    for (const g of groups) {
      g.idx.forEach((pi, k) => {
        const p = net.pieces[pi]!;
        const s = shown.current[pi]!;
        const e = easeOutBack(s);
        const [x, , z] = toThree(p.pose.x, p.pose.y);
        tmp.p.set(x, (1 - e) * 1.5, z);
        tmp.q.setFromAxisAngle(tmp.y, p.pose.heading);
        tmp.s.setScalar(s < 0.001 ? 0 : 0.6 + 0.4 * Math.min(1, e));
        tmp.m.compose(tmp.p, tmp.q, tmp.s).multiply(g.part.matrix);
        g.mesh.setMatrixAt(k, tmp.m);
      });
      g.mesh.instanceMatrix.needsUpdate = true;
    }
  });

  return (
    <>
      {groups.map((g, i) => (
        <primitive key={i} object={g.mesh} frustumCulled={false} />
      ))}
    </>
  );
}

/** Where the "why it stopped" bubble of each dead twin sits: just past its buffer stop. */
function BufferStopAnchors({ net }: { net: Network }) {
  return (
    <>
      {net.pieces
        .filter((p) => p.kind === "track_end" && p.owner.startsWith("twin:"))
        .map((p) => {
          const at = offset(p.pose, 0, 1.6);
          return <Anchor key={p.id} id={`stop:${p.owner.slice(5)}`} position={toThree(at.x, at.y, 0.6)} />;
        })}
    </>
  );
}

// ---------------------------------------------------------------- trains

interface TrainProps {
  id: string;
  lane: Lane;
  colors: { body: string; accent: string };
  frame: React.RefObject<Frame>;
  /** Which cars make up the train right now (front first). */
  cars: (f: Frame) => CarKind[];
  y: (f: Frame) => number;
  coins: (f: Frame) => number;
  emblem?: "hero" | "ghost";
  ghost?: number;
  visible?: (f: Frame) => boolean;
  stoppedAt?: number | null;
}

const SLOTS = 4;
const KINDS: CarKind[] = ["train_loco", "train_wagon", "train_cargo"];

/** A train built from the Astra cars, following its lane. Cargo coins follow revenue; stopped trains turn grey. */
function Train({ id, lane, colors, frame, cars, y, coins, emblem, ghost, visible, stoppedAt }: TrainProps) {
  const { scene } = useGLTF(MODELS.trains);
  const toggle = useBubbles((s) => s.toggle);
  const built = useMemo(() => {
    const fade = (m: THREE.Material) => {
      if (ghost === undefined) return m;
      const c = m.clone();
      c.transparent = true;
      c.opacity = ghost;
      c.depthWrite = false;
      return c;
    };
    const body = fade((findMaterial(scene, "Body") ?? new THREE.MeshStandardMaterial()).clone()) as THREE.MeshStandardMaterial;
    const accent = fade((findMaterial(scene, "Accent") ?? new THREE.MeshStandardMaterial()).clone()) as THREE.MeshStandardMaterial;
    body.color.set(colors.body);
    accent.color.set(colors.accent);
    const gold = fade(findMaterial(scene, "Gold") ?? new THREE.MeshStandardMaterial({ color: "#F2C14E" }));
    const slots = Array.from({ length: SLOTS }, () => {
      const group = new THREE.Group();
      const byKind = Object.fromEntries(
        KINDS.map((k) => {
          const car = cloneCar(scene, k, { body, accent });
          if (ghost !== undefined)
            car.traverse((o) => {
              const m = o as THREE.Mesh;
              if (m.isMesh && !Array.isArray(m.material) && m.material !== body && m.material !== accent) m.material = fade(m.material);
            });
          group.add(car);
          return [k, car];
        }),
      ) as Record<CarKind, THREE.Object3D>;
      return { group, byKind };
    });
    // Roof emblem on the loco (ours: the hero star; twins: the "from the past" clock plate).
    if (emblem) {
      const src = scene.getObjectByName(emblem === "hero" ? "emblem_hero" : "emblem_ghost");
      if (src) {
        const e = src.clone(true);
        e.position.set(0, 0.61, 0.42);
        e.rotation.set(0, 0, 0);
        slots[0]!.byKind.train_loco.add(e);
      }
    }
    const coinMesh = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.1, 0.1, 0.035, 14), gold, MAX_COINS);
    const m = new THREE.Matrix4();
    for (let i = 0; i < MAX_COINS; i++) {
      const layer = Math.floor(i / 8);
      const j = i % 8;
      m.makeTranslation((j % 2 ? 0.12 : -0.12) + layer * 0.03, 0.27 + layer * 0.04, -0.45 + Math.floor(j / 2) * 0.3 + layer * 0.06);
      coinMesh.setMatrixAt(i, m);
    }
    coinMesh.count = 0;
    return { slots, body, accent, coinMesh };
  }, [scene, colors.body, colors.accent, emblem, ghost]);

  useFrame(() => {
    const f = frame.current;
    const show = visible ? visible(f) : true;
    const kinds = cars(f);
    const stopped = stoppedAt != null && f.month >= stoppedAt && f.chapter !== "idea" && f.chapter !== "hero";
    built.body.color.set(stopped ? STOPPED.body : colors.body);
    built.accent.color.set(stopped ? STOPPED.accent : colors.accent);
    let along = y(f);
    built.slots.forEach((slot, i) => {
      const kind = kinds[i];
      slot.group.visible = show && kind !== undefined;
      if (!kind) return;
      for (const k of KINDS) slot.byKind[k].visible = k === kind;
      const len = CAR_LENGTH[kind];
      const centre = along - len / 2;
      along -= len + CAR_GAP;
      const pose: Pose = poseAtY(lane.path, centre);
      const [x, , z] = toThree(pose.x, pose.y);
      slot.group.position.set(x, RAIL_TOP, z);
      slot.group.rotation.y = pose.heading;
      if (kind === "train_cargo" && built.coinMesh.parent !== slot.byKind.train_cargo) slot.byKind.train_cargo.add(built.coinMesh);
    });
    built.coinMesh.count = Math.max(0, Math.min(MAX_COINS, coins(f)));
  });

  return (
    <>
      {built.slots.map((s, i) => (
        <primitive
          key={i}
          object={s.group}
          onClick={(e: { stopPropagation: () => void }) => {
            e.stopPropagation();
            toggle(id);
          }}
          onPointerOver={() => void (document.body.style.cursor = "pointer")}
          onPointerOut={() => void (document.body.style.cursor = "")}
        />
      ))}
    </>
  );
}

/** Carries a bubble along with a train's locomotive (trains and bubbles stay separate). */
function Follow({ lane, frame, y, visible, children }: { lane: Lane; frame: React.RefObject<Frame>; y: (f: Frame) => number; visible?: (f: Frame) => boolean; children: React.ReactNode }) {
  const ref = useRef<THREE.Group>(null);
  useFrame(() => {
    const g = ref.current;
    if (!g) return;
    const f = frame.current;
    const pose = poseAtY(lane.path, y(f) - CAR_LENGTH.train_loco / 2);
    const [x, , z] = toThree(pose.x, pose.y);
    g.position.set(x, RAIL_TOP, z);
    g.visible = visible ? visible(f) : true;
  });
  return <group ref={ref}>{children}</group>;
}

export const twinAccent = (index: number) => TWIN_ACCENTS[index % TWIN_ACCENTS.length]!;

function TwinTrain({ lane, index, frame }: { lane: Lane; index: number; frame: React.RefObject<Frame> }) {
  const curve = lane.curve!;
  const accent = twinAccent(index);
  const team = (month: number) => [...curve.points].reverse().find((p) => p.month <= month && p.teamSize !== null)?.teamSize ?? curve.points.find((p) => p.teamSize !== null)?.teamSize ?? 2;
  const y = (f: Frame) => f.twinY(lane.id, lane.endMonth);
  return (
    <>
    <Train
      id={lane.id}
      lane={lane}
      colors={{ body: TWIN_BODY, accent }}
      emblem="ghost"
      frame={frame}
      cars={(f) => ["train_loco", ...Array<CarKind>(Math.min(2, Math.max(0, Math.round(Math.log2(team(f.month))) - 1))).fill("train_wagon"), "train_cargo"]}
      y={y}
      visible={(f) => f.twinVisible(lane.id)}
      stoppedAt={lane.endMonth}
      coins={(f) => (f.chapter === "hero" || f.chapter === "idea" ? twinCoins(curve, 0) : twinCoins(curve, f.month))}
    />
    <Follow lane={lane} frame={frame} y={y} visible={(f) => f.twinVisible(lane.id)}>
      <Anchor id={lane.id} position={[0, 0.9, index % 2 === 1 ? 1.9 : -1.3]} />
    </Follow>
    </>
  );
}

/** Why-now signals beside our line: green = the cause is gone, yellow = weaker, red = still around. */
function Signals({ whyNow }: { whyNow: WhyNowVerdict[] }) {
  const chapter = useClock((s) => s.chapter);
  const { scene } = useGLTF(MODELS.props);
  const posts = useMemo(
    () =>
      whyNow.map((v) => {
        const lit = { gone: "LampGreen", weaker: "LampYellow", still_alive: "LampRed", unclear: null }[v.verdict];
        const top = { gone: "#3FA66B", weaker: "#F6C453", still_alive: "#D64545", unclear: "#9AA3AE" }[v.verdict];
        return cloneAsset(scene, "signal_post", { LampTop: top }, lit ? { [lit]: 1.2, LampTop: 0.35 } : { LampTop: 0.2 });
      }),
    [scene, whyNow],
  );
  if (chapter !== "us" && chapter !== "doors") return null;
  return (
    <>
      {posts.map((post, i) => {
        const [x, , z] = toThree(-1.2, -1.4 - i * 1.7);
        return (
          <group key={i} position={[x, 0, z]} scale={1.6}>
            <primitive object={post} />
            <Anchor id={`signal:${i}`} position={[-1, 0.7, 0]} />
          </group>
        );
      })}
    </>
  );
}

// ---------------------------------------------------------------- scenery

/** Our home station (its orange roof is ours), beside the start of the trunk. */
function HomeStation({ y }: { y: number }) {
  const { scene } = useGLTF(MODELS.stations);
  const station = useMemo(() => cloneAsset(scene, "station_home"), [scene]);
  const [x, , z] = toThree(0, y);
  return <primitive object={station} position={[x, 0, z]} />;
}

const NATURE = ["pine_tall", "pine_tall", "pine_small", "pine_small", "pine_autumn", "tree_round", "bush", "rock_a", "rock_b"];

/** Ground and a few pines, rocks and bushes (snow-capped: we end in Lapland), kept away from every track. */
function Ground({ net }: { net: Network }) {
  const { scene } = useGLTF(MODELS.nature);
  const items = useMemo(() => {
    const out: { obj: THREE.Object3D; x: number; y: number; s: number; r: number }[] = [];
    let seed = 7;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const yMin = net.startY - 6;
    const yMax = net.horizonMonth * Y_PER_MONTH + 10;
    for (let i = 0; out.length < 45 && i < 3000; i++) {
      const x = (rnd() - 0.5) * 50;
      const y = yMin + rnd() * (yMax - yMin);
      const clear = net.lanes.every((l) => Math.abs(poseAtY(l.path, y).x - x) > 1.8 || y < l.path[0]!.y - 1 || y > l.path.at(-1)!.y + 2) && Math.abs(x) > 2.4;
      const nearHome = Math.abs(x) < 9 && y < net.startY + 9;
      if (clear && !nearHome) out.push({ obj: cloneAsset(scene, NATURE[Math.floor(rnd() * NATURE.length)]!), x, y, s: 0.9 + rnd() * 0.5, r: rnd() * Math.PI * 2 });
    }
    return out;
  }, [net, scene]);
  const yMid = -((net.startY + net.horizonMonth * Y_PER_MONTH) / 2);
  return (
    <>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.01, yMid]}>
        <planeGeometry args={[120, net.horizonMonth * Y_PER_MONTH - net.startY + 80]} />
        <meshStandardMaterial color="#E9EEDC" roughness={1} />
      </mesh>
      {items.map((t, i) => {
        const [x, , z] = toThree(t.x, t.y);
        return <primitive key={i} object={t.obj} position={[x, 0, z]} scale={t.s} rotation={[0, t.r, 0]} />;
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
