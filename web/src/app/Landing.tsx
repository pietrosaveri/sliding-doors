import { useEffect, useRef, useState } from "react";
import { AssetIcon } from "./AssetIcon";
import { go, type Role } from "./session";
import { TrainSide } from "./TrainSide";
import "./landing.css";

/** Prices per side (design/tickets.md), one line on what each plan gets. */
export const PLANS: Record<Role, { name: string; price: string; gets: string }[]> = {
  startup: [
    { name: "Free", price: "€0", gets: "Your twins, verified revenue, 2 tickets a month" },
    { name: "Credits", price: "€49 / 100", gets: "Send tickets when you need them (10 credits each)" },
    { name: "Season ticket", price: "€29 / month", gets: "Full history, killer alerts, 5 tickets + tickets earned with sales" },
  ],
  investor: [
    { name: "Free", price: "€0", gets: "Anonymous verified startups, alerts a day late, 2 tickets a month" },
    { name: "Credits", price: "€49 / 100", gets: "Tickets and agent API queries, paid per use" },
    { name: "Season ticket", price: "€149 / month", gets: "Instant alerts, agent API, 20 tickets a month" },
  ],
};

type Stop = "startup" | "investor" | "how" | "plans";
const MENU: { id: Stop; label: string }[] = [
  { id: "startup", label: "Startups" },
  { id: "investor", label: "Investors" },
  { id: "how", label: "How it works" },
  { id: "plans", label: "Pricing" },
];

/** What each side reads beside the train. */
const COPY: Record<Role, { title: string; body: string; cta: string }> = {
  startup: {
    title: "Learn from the startups that came before you.",
    body: "Who tried your idea, what stopped them, which door is still open. Then get funded by your own sales.",
    cta: "Board your train",
  },
  investor: {
    title: "Verified startups, the day they cross your bar.",
    body: "Revenue read from CREEM, not typed into a deck. Anonymous until both sides say yes, repaid with a share of every sale.",
    cta: "Open your station",
  },
};

/** The route for each side: one stop per agent, in the order you meet them. */
const ROUTES: Record<Role, { agent: string; does: string }[]> = {
  startup: [
    { agent: "Sign up", does: "Four lines about your startup. We open a CREEM store in your name." },
    { agent: "Scout", does: "Finds the startups that tried your idea, rebuilds each one's life from its own website over the years, and names what stopped them. Then checks whether each cause still holds today." },
    { agent: "Launcher", does: "Proposes your first customer, the channels and the prices, from what the survivors did. One click publishes the tiers as CREEM products." },
    { agent: "Watcher", does: "Reads every sale on your store: MRR, growth, churn, all verified. Sets your numbers against what the twins really earned." },
    { agent: "Matchmaker", does: "When your verified numbers cross an investor's bar, they hear about it. Send a ticket: an answer within 7 days." },
    { agent: "Dealmaker", does: "Proposes terms from your revenue and your risk. Cheques unlock at customer milestones, repaid with a share of sales up to a cap." },
    { agent: "Killer watch", does: "Keeps reading the news about the causes that stopped your twins, so you hear first when one comes back." },
  ],
  investor: [
    { agent: "Your bar", does: "Sectors, countries, the minimum revenue, customers or churn you want to see." },
    { agent: "Matchmaker", does: "Alerts you the day a startup's verified numbers cross it. You see a codename until both sides say yes." },
    { agent: "Tickets", does: "Ask to board. The startup stamps your ticket or declines it; silence for 7 days gives the fare back." },
    { agent: "Dealmaker", does: "Fund in milestone cheques. Repayment is a CREEM revenue split: payouts arrive on their own, sale by sale." },
    { agent: "Market and fund watch", does: "Who funded the twins that survived, and new funds the day they launch in your sectors." },
    { agent: "Agent desk", does: "Query our agents from your own tools, paid per call with credits." },
  ],
};

/** Landing: one pill menu, the big train on full-width rails, then how it works and the fares. */
export function Landing({ section }: { section?: string }) {
  const ride = useRef<HTMLElement>(null);
  const progress = useRef(0);
  const [p, setP] = useState(0);
  const [at, setAt] = useState<Stop>("startup");

  // Scroll drives the ride: 0 = the startup's view, 1 = the train has rolled on and the investor's copy shows.
  useEffect(() => {
    const onScroll = () => {
      const el = ride.current;
      if (!el) return;
      const span = el.offsetHeight - innerHeight;
      const v = Math.min(1, Math.max(0, (scrollY - el.offsetTop) / Math.max(1, span)));
      progress.current = v;
      setP(v);
      const how = document.getElementById("how")!.offsetTop - innerHeight * 0.4;
      const plans = document.getElementById("plans")!.offsetTop - innerHeight * 0.4;
      setAt(scrollY >= plans ? "plans" : scrollY >= how ? "how" : v >= 0.5 ? "investor" : "startup");
    };
    onScroll();
    addEventListener("scroll", onScroll, { passive: true });
    addEventListener("resize", onScroll);
    return () => {
      removeEventListener("scroll", onScroll);
      removeEventListener("resize", onScroll);
    };
  }, []);

  useEffect(() => {
    if (section) requestAnimationFrame(() => jump(section as Stop));
  }, [section]);

  const jump = (id: Stop) => {
    const el = ride.current;
    if (id === "startup") return scrollTo({ top: 0, behavior: "smooth" });
    if (id === "investor" && el) return scrollTo({ top: el.offsetTop + el.offsetHeight - innerHeight, behavior: "smooth" });
    document.getElementById(id)?.scrollIntoView({ behavior: "smooth" });
  };

  const role: Role = at === "investor" ? "investor" : "startup";
  // Each caption fades while the train is parked at its end of the track.
  const drive = () => smooth((progress.current - 0.12) / 0.76);
  const show = (r: Role) => Math.max(0, Math.min(1, r === "startup" ? (0.12 - p) / 0.12 : (p - 0.88) / 0.12));

  return (
    <div className="sd landing">
      <header className="pill-nav">
        <nav aria-label="Sections">
          {MENU.map((m) => (
            <button key={m.id} className={at === m.id ? "on" : ""} onClick={() => jump(m.id)}>
              {m.label}
            </button>
          ))}
        </nav>
        <div className="pill-nav-right">
          <button className="btn btn-soft btn-sm" onClick={() => go(`#/login?role=${role}&mode=login`)}>
            Log in
          </button>
          <button className={`btn btn-sm ${role === "startup" ? "btn-primary" : "btn-dark"}`} onClick={() => go(`#/login?role=${role}&mode=signup`)}>
            Sign up
          </button>
        </div>
      </header>

      <section className="ride" ref={ride}>
        <div className="ride-stage">
          <a className="big-logo" href="#/" aria-label="Sliding Doors">
            <img src="/images/logo.svg" alt="Sliding Doors" />
          </a>
          <div className="ride-band">
            <TrainSide fit="close" noseAt={0.47} tailAt={0.485} drive={drive} className="ride-rails" />
            {(["startup", "investor"] as const).map((r) => (
              <div key={r} className={`ride-copy ride-copy-${r}`} style={{ opacity: show(r), transform: `translateY(${(1 - show(r)) * 16}px)`, pointerEvents: show(r) > 0.5 ? "auto" : "none" }} inert={show(r) <= 0.5} aria-hidden={show(r) <= 0.5}>
                <span className="eyebrow">{r === "startup" ? "For startups" : "For investors"}</span>
                <h1>{COPY[r].title}</h1>
                <p className="body-lg">{COPY[r].body}</p>
                <button className={`btn ${r === "startup" ? "btn-primary" : "btn-dark"}`} onClick={() => go(`#/login?role=${r}&mode=signup`)}>
                  {COPY[r].cta}
                </button>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="how" id="how">
        <div className="how-head">
          <h2 className="display-lg">How it works</h2>
          <p className="body-lg">
            Agents do the reading and the checking. You see every source. Two routes, one line: startups ride the train, investors board it.
          </p>
        </div>

        <div className="routes">
          {(["startup", "investor"] as const).map((r) => (
            <div className={`route route-${r}`} key={r}>
              <div className="route-head">
                <AssetIcon model={r === "startup" ? "stations" : "props"} name={r === "startup" ? "station_home" : "milestone_flag"} className="route-icon" from={r === "startup" ? [-7, 1.4, 0] : [0, 0.5, 7]} />
                <h3>{r === "startup" ? "If you're building" : "If you're investing"}</h3>
              </div>
              <ol>
                {ROUTES[r].map((s) => (
                  <li key={s.agent}>
                    <b>{s.agent}</b>
                    <span>{s.does}</span>
                  </li>
                ))}
              </ol>
            </div>
          ))}
        </div>

        <div className="engine">
          <div className="engine-row">
            <AssetIcon model="props" name="coin" className="engine-icon" />
            <div>
              <h3>CREEM, the money</h3>
              <p>
                Each startup gets its own store: <b>products</b> and <b>checkouts</b> for every tier, <b>webhooks</b> for every sale, and revenue <b>stats</b> we never type in ourselves. Investors are repaid through a <b>revenue split</b> that pays them sale by sale. Our own plans run on CREEM too: credits and the season ticket.
              </p>
            </div>
          </div>
          <div className="engine-row">
            <AssetIcon model="props" name="signal_post" className="engine-icon" />
            <div>
              <h3>Keenable, the reading</h3>
              <p>
                <b>Search</b> finds the twins and the news. The <b>Time Machine</b> reads their websites as they were, year by year. <b>SELECT</b> pulls who funded whom from the web as rows. <b>Monitors</b> keep watching the causes that killed them, and new funds, every day.
              </p>
            </div>
          </div>
          <p className="engine-note">Claude reasons over what they return; every claim keeps its link.</p>
        </div>
      </section>

      <section className="fares" id="plans">
        <div className="fares-head">
          <h2 className="display-lg">Pricing</h2>
          <AssetIcon model="tickets" name="ticket" className="fares-icon" from={[0, 7, 0.01]} />
        </div>
        <div className="fare-board">
          {(["startup", "investor"] as const).map((side) => (
            <div key={side} className="fare-col">
              <h3>{side === "startup" ? "Startups" : "Investors"}</h3>
              {PLANS[side].map((pl) => (
                <div className="fare" key={pl.name}>
                  <span className="fare-name">{pl.name}</span>
                  <i />
                  <strong>{pl.price}</strong>
                  <span className="fare-gets">{pl.gets}</span>
                </div>
              ))}
            </div>
          ))}
        </div>
        <p className="fares-note">A ticket buys an answer within 7 days, not a yes. Payments by CREEM.</p>
      </section>

      <footer className="footer">Keenable provides the data, Claude helps interpret it, and CREEM handles payments.</footer>
    </div>
  );
}

const smooth = (t: number) => {
  const x = Math.min(1, Math.max(0, t));
  return x * x * (3 - 2 * x);
};
