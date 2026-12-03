import { useStore } from "../state/store";
import { InvestorPanel } from "./panels/InvestorPanel";
import { MilestonePanel, OfficePanel } from "./panels/OfficePanel";
import { ProfilePanel } from "./panels/ProfilePanel";
import { SignalPanel, TwinPanel } from "./panels/ResearchPanels";
import { TrainPanel } from "./panels/TrainPanel";

export function SidePanel() {
  const selection = useStore((s) => s.selection);
  const select = useStore((s) => s.select);
  const open = selection !== null;
  return (
    <aside className={`side ${open ? "open" : ""}`} aria-hidden={!open}>
      <button className="side-close" onClick={() => select(null)} aria-label="Close panel">
        ×
      </button>
      <div className="side-body" key={selection ? JSON.stringify(selection) : "none"}>
        {selection?.kind === "train" && <TrainPanel />}
        {selection?.kind === "milestone" && <MilestonePanel index={selection.index} />}
        {selection?.kind === "office" && <OfficePanel />}
        {selection?.kind === "investor" && <InvestorPanel investorId={selection.investorId} />}
        {selection?.kind === "signal" && <SignalPanel index={selection.index} />}
        {selection?.kind === "twin" && <TwinPanel name={selection.name} />}
        {selection?.kind === "profile" && <ProfilePanel startupId={selection.startupId} />}
      </div>
    </aside>
  );
}
