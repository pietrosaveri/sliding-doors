import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { euros } from "../lib/format";
import { ghostZ, mrrToX, TRACK_END, TRACK_START, wagonsFor, Z } from "../lib/layout";
import { useMatch, useResearch, useStore } from "../state/store";
import { GhostEmptyState, GhostLines } from "./Ghosts";
import { InvestorStations, useInvestorLayout, type StationInfo } from "./InvestorStations";
import { Label } from "./Label";
import { SaleFx } from "./SaleFx";
import type { KeepOut } from "./Scenery";
import { Trees, Props } from "./Scenery";
import { Signals } from "./Signals";
import { BufferStop, MilestoneStations, TicketOffice } from "./Stations";
import { Track } from "./Track";
import { Train } from "./Train";
import { founderFocusX } from "./CameraRig";
import { focusCamera, live } from "./shared";

const MAIN = [new THREE.Vector3(TRACK_START, 0, 0), new THREE.Vector3(TRACK_END, 0, 0)];

export function FounderScene() {
  const detail = useStore((s) => s.detail);
  const { research } = useResearch();
  const layout = useInvestorLayout();
  const mrr = detail?.traction?.mrr ?? 0;
  const twins = research?.twins ?? null;
  const ghostRows = Math.max(3, twins?.length ?? 0);
  const keepOut = useMemo(() => founderKeepOut(layout, ghostRows), [layout, ghostRows]);

  // Frame the train whenever its target moves (first load and every sale).
  const hasTwins = (twins?.length ?? 0) > 0;
  const lastFocus = useRef<{ x: number; twins: boolean } | null>(null);
  useEffect(() => {
    // Re-frame on first load, when research appears, or when the train would drift out of view;
    // small moves stay in frame so the audience sees the train advance.
    const x = founderFocusX(mrrToX(mrr));
    const prev = lastFocus.current;
    if (prev && prev.twins === hasTwins && Math.abs(prev.x - x) < 6) return;
    lastFocus.current = { x, twins: hasTwins };
    focusCamera(x, hasTwins ? -7 : -3.5, { followTrain: prev ? 3.5 : 0, zoomFactor: hasTwins ? 0.88 : 1 });
  }, [mrr, hasTwins]);

  return (
    <group>
      <Trees keepOut={keepOut} />
      <Props keepOut={keepOut} />
      <Track points={MAIN} />
      <BufferStop x={TRACK_START + 0.3} />
      <BufferStop x={TRACK_END - 0.3} />
      <MilestoneStations mrr={mrr} />
      <TicketOffice tiers={research?.launched ?? []} />
      <InvestorStations layout={layout} />
      {research?.whyNow?.length ? <Signals verdicts={research.whyNow} /> : null}
      {twins?.length ? <GhostLines twins={twins} killers={research?.killers ?? null} history={research?.history ?? null} /> : <GhostEmptyState />}
      {detail && <OurTrain mrr={mrr} />}
      <SaleFx />
    </group>
  );
}

function OurTrain({ mrr }: { mrr: number }) {
  const detail = useStore((s) => s.detail)!;
  const investorId = useStore((s) => s.investorId);
  const investors = useStore((s) => s.investors);
  const select = useStore((s) => s.select);
  const match = useMatch(investorId);
  const matched = match?.status === "matched";
  const investorName = investors.find((i) => i.id === investorId)?.name;
  return (
    <Train
      x={mrrToX(mrr)}
      wagons={wagonsFor(mrr)}
      frost={matched ? 0 : 1}
      onClick={() => select({ kind: "train" })}
      onMove={(x, v) => {
        live.trainX = x;
        live.trainSpeed = v;
      }}
      label={
        <Label position={[-1.3, 2.6, 0]} className={`lbl-train ${matched ? "is-matched" : "is-anon"}`} onClick={() => select({ kind: "train" })}>
          <span className="lbl-row">
            <span className="lock">{matched ? "●" : "◌"}</span>
            <strong>{matched ? detail.name : detail.codename}</strong>
          </span>
          <span className="lbl-sub">{matched ? `Matched · ${euros(mrr)} MRR` : `Anonymous to ${investorName ?? "investors"}`}</span>
        </Label>
      }
    />
  );
}

function founderKeepOut(layout: StationInfo[], ghostRows: number): KeepOut {
  const ghostBack = ghostZ(ghostRows - 1) - 1.8;
  return (x, z) => {
    if (Math.abs(z) < 2.4) return true;
    if (z > Z.platform - 4.2 && z < 2.8 && x > -31 && x < 27) return true;
    if (Math.abs(z - Z.signal) < 0.8) return true;
    if (z < -4.6 && z > ghostBack && x > -26 && x < 31) return true;
    for (const s of layout) {
      if (x > s.x - 8.5 && x < s.x + 3.4 && z > -0.5 && z < Z.investorStation + 3.2) return true;
      if (Math.abs(x - s.thresholdX) < 1 && Math.abs(z - 3) < 1) return true;
    }
    return false;
  };
}
