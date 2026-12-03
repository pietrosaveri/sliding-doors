/**
 * Rehearses the whole demo (B10) against the running server, on the real APIs:
 * how to sell and the projection → live test sale → refreshed traction → an
 * investor's milestone (paying companies) crossed → paid
 * intro (ticket v2: monthly allowance first, then credits) → acceptance, and a
 * decline (the fare stays spent) → offer from the research
 * (a milestone cheque) → tranche unlocked → syndicate split on CREEM → capital confirmed by the founder → next sale →
 * estimated payouts → split removed at the cap. It also checks what an investor
 * sees on the event stream (anonymity, then the name after the match) and asks
 * the voice Conductor a question.
 *
 * It resets the deals first and leaves the world ready for the next run: the
 * startup's sales, research and credits stay. Real test-card payments: run it
 * once or twice, not in a loop.
 *
 *   npm start                                   # in another terminal
 *   npm run rehearse -- [--startup "Studiolo"] [--api http://localhost:8787] [--keep] [--arm-only]
 *
 * At the end it resets the deals and re-arms the stage moment: test sales are
 * permanent, so the last investor's milestone moves one paying company above today's,
 * and the next demo sale crosses it live.
 * --keep leaves the rehearsal's matches and repaid deal in place.
 * --arm-only only resets and re-arms (no sales): run it right before going on stage.
 */
const args = process.argv.slice(2);
const option = (name: string, fallback: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1]! : fallback;
};
const API = option("api", "http://localhost:8787");
const NAME = option("startup", "Studiolo");

type Json = any;
const failures: string[] = [];
const ok = (label: string, cond: boolean, detail = "") => {
  console.log(`${cond ? "  ✓" : "  ✗"} ${label}${detail ? `: ${detail}` : ""}`);
  if (!cond) failures.push(label);
};
const euros = (cents: number) => `€${(cents / 100).toFixed(2)}`;

async function call(actor: string | null, method: string, path: string, body?: unknown): Promise<{ status: number; json: Json }> {
  const res = await fetch(API + path, {
    method,
    headers: { "Content-Type": "application/json", ...(actor ? { "X-Actor": actor } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, json: text ? JSON.parse(text) : null };
}
async function must(actor: string | null, method: string, path: string, body?: unknown): Promise<Json> {
  const res = await call(actor, method, path, body);
  if (res.status >= 400) throw new Error(`${method} ${path} → ${res.status}: ${JSON.stringify(res.json)}`);
  return res.json;
}
async function until<T>(label: string, fn: () => Promise<T | null | undefined | false>, seconds = 120): Promise<T> {
  for (let i = 0; i < seconds; i++) {
    const v = await fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`Timed out waiting for ${label}`);
}

/** Reads an SSE stream in the background and keeps the events from now on (the stream replays older history first). */
function listen(actor: string) {
  const since = Date.now();
  const seen: { type: string; payload: Json; createdAt: number }[] = [];
  const ctrl = new AbortController();
  void (async () => {
    const res = await fetch(`${API}/api/events/stream?actor=${encodeURIComponent(actor)}`, { signal: ctrl.signal });
    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    let buf = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf("\n\n")) >= 0) {
        const chunk = buf.slice(0, i);
        buf = buf.slice(i + 2);
        const data = chunk.split("\n").find((l) => l.startsWith("data:"));
        if (data) {
          try {
            const event = JSON.parse(data.slice(5));
            if (event.createdAt >= since) seen.push(event);
          } catch {
            // keep-alive or non-JSON line
          }
        }
      }
    }
  })().catch(() => {});
  return { seen, stop: () => ctrl.abort() };
}

// ---------- the world ----------
const startups = await must(null, "GET", "/api/startups");
const startup = startups.find((s: Json) => s.name === NAME);
if (!startup) throw new Error(`No startup named ${NAME}: run prep and seed first`);
const S = startup.id as string;
const founder = `founder:${S}`;
const investors: Json[] = await must(null, "GET", "/api/investors");
const by = (name: string) => investors.find((i) => i.name === name) ?? (() => { throw new Error(`No investor ${name}: run the seed`); })();
const [lead, declined, late] = [by("Navigli Angels"), by("Alpine AI Fund"), by("Brera Seed")];
const inv = (i: Json) => `investor:${i.id}`;

/** Resets deals and matches, then puts the last investor's milestone one paying company above today's count. */
async function arm(): Promise<void> {
  await must(founder, "POST", `/api/startups/${S}/reset-deals`);
  const customers = (await must(founder, "GET", `/api/startups/${S}`)).traction?.customers ?? 0;
  const { minMrr: _mrr, ...thesis } = late.thesis;
  const res = await must(inv(late), "PATCH", `/api/investors/${late.id}/thesis`, { ...thesis, minCustomers: customers + 1 });
  const status = res.matches.find((m: Json) => m.startupId === S)?.status;
  console.log(`Armed: ${late.name} enters at ${customers + 1} paying companies (today ${customers}, now "${status}"); the next demo sale crosses it live.`);
}

if (args.includes("--arm-only")) {
  await arm();
  process.exit(0);
}

console.log(`\n${NAME} (${startup.codename})`);
await arm();
const before = await must(founder, "GET", `/api/startups/${S}`);
ok("research is cached", (before.research.twins?.length ?? 0) > 0 && (before.research.whyNow?.length ?? 0) > 0, `${before.research.twins?.length} twins, ${before.research.whyNow?.length} verdicts`);
ok("store is launched on CREEM", (before.research.launched?.length ?? 0) > 0, before.research.launched?.map((t: Json) => `${t.name} ${euros(t.price)}`).join(", "));
console.log(`  MRR ${euros(before.traction?.mrr ?? 0)} from ${before.traction?.customers ?? 0} customers`);
const gtm = before.research.launchPlan?.goToMarket;
ok("the Launcher says how to sell", !!gtm?.firstCustomer && gtm.channels?.length > 0, gtm ? `${gtm.channels.map((c: Json) => c.channel).join("; ")}` : "no goToMarket");
const projection = await must(founder, "GET", `/api/startups/${S}/projection`);
ok(
  "projection against the twins",
  projection.scenarios.length > 0,
  `month ${projection.ourMonth}, ${projection.following ? `following ${projection.following.twin} (×${projection.following.ratio})` : "no twin at our age"}, ${projection.scenarios.map((x: Json) => `${x.twin} ${x.monthlyGrowthPct}%/mo`).join(", ")}`,
);

// ---------- 1. a live sale pushes an investor over their threshold ----------
console.log("\n1. Live sale");
const stream = listen(inv(late));
const lateBefore = before.matches.find((m: Json) => m.investorId === late.id);
const sale = await must(founder, "POST", `/api/startups/${S}/demo-sale`);
console.log(`  paying ${sale.tier} (${euros(sale.price)}) with the test card…`);
const after = await until("the sale to reach traction", async () => {
  const d = await must(founder, "GET", `/api/startups/${S}`);
  return (d.traction?.customers ?? 0) > (before.traction?.customers ?? 0) && d;
}, 180);
ok("traction refreshed from CREEM", after.traction.mrr > before.traction.mrr, `MRR ${euros(before.traction.mrr)} → ${euros(after.traction.mrr)}`);
const crossed = after.matches.find((m: Json) => m.investorId === late.id);
ok(`${late.name} crosses their threshold live`, !lateBefore?.matches && crossed?.matches === true, crossed?.status);
await until("threshold_crossed on the investor's stream", async () => stream.seen.find((e) => e.type === "threshold_crossed"), 20).catch(() => null);
const alert = stream.seen.find((e) => e.type === "threshold_crossed");
ok("investor's stream gets the alert, anonymous", !!alert && !JSON.stringify(alert.payload).includes(NAME), alert ? `codename ${alert.payload.codename}` : "no event");
const anon = await must(inv(late), "GET", `/api/startups/${S}`);
ok("investor sees no name before a match", anon.name === null, `sees "${anon.codename}"`);

// ---------- 2. paid intros (ticket v2): two accepted, one declined ----------
console.log("\n2. Intros");
for (const i of [lead, declined, late]) {
  const res = await must(inv(i), "POST", `/api/investors/${i.id}/intro`, { startupId: S });
  ok(`${i.name} pays for an intro ticket`, res.ticket?.status === "requested" && res.ticket?.paidWith !== null, `paid with ${res.ticket?.paidWith}`);
}
for (const i of [lead, late]) await must(founder, "POST", `/api/startups/${S}/intro/respond`, { investorId: i.id, accept: true });
const declinedRes = await must(founder, "POST", `/api/startups/${S}/intro/respond`, { investorId: declined.id, accept: false });
ok(`${declined.name}'s intro is declined (the fare stays spent)`, declinedRes.ticket?.status === "declined", declinedRes.ticket?.stamps.map((s: Json) => s.action).join(" → "));
const revealed = await must(inv(lead), "GET", `/api/startups/${S}`);
ok("name revealed to a matched investor", revealed.name === NAME);
const tickets = await must(inv(lead), "GET", `/api/investors/${lead.id}/tickets`);
ok("ticket boarded with intro + accept stamps", tickets[0]?.status === "boarded", tickets[0]?.stamps.map((s: Json) => s.action).join(" → "));

// ---------- 3. offer and syndicate split ----------
console.log("\n3. Deal");
const offer = await must(founder, "POST", `/api/startups/${S}/offer`);
console.log(`  offer from the research: risk ${offer.risk}, ${euros(offer.terms.amount)} for ${offer.terms.sharePct}% of revenue up to ${offer.terms.capMultiple}×`);
for (const t of offer.terms.tranches ?? []) console.log(`    ${euros(t.amount)} at ${t.milestone.label}${t.unlockedAt ? " (reached)" : ""}`);
ok("an early-stage startup gets a milestone cheque", (offer.terms.tranches?.length ?? 0) > 0);
// The rehearsal shrinks the tranches (first one €4) so one sale reaches the cap and the split removal can be seen.
const scale = offer.terms.tranches?.length ? 400 / offer.terms.tranches[0].amount : 1;
const terms = offer.terms.tranches?.length
  ? { ...offer.terms, tranches: offer.terms.tranches.map((t: Json) => ({ ...t, amount: Math.max(1, Math.round(t.amount * scale)) })) }
  : { ...offer.terms, amount: 400 };
const deal = await must(founder, "POST", `/api/startups/${S}/deals`, {
  terms,
  participants: [{ investorId: lead.id, weight: 0.5 }, { investorId: late.id, weight: 0.5 }],
  requireMatch: true,
});
ok("real CREEM split created", !!deal.splitId, `${deal.splitId}, shares ${deal.recipients.map((r: Json) => r.sharePct + "%").join(" + ")}`);
const unlocked = await until("tranche_unlocked on the investor's stream", async () => stream.seen.find((e) => e.type === "tranche_unlocked"), 10).catch(() => null);
ok("milestones already reached unlock their tranche", !!unlocked, unlocked ? `${unlocked.payload.milestone.label}: ${euros(unlocked.payload.amount)} of ${euros(unlocked.payload.committed)}` : "no event");
ok("capital is pledged, not received", deal.recipients.every((r: Json) => r.capital === "pledged") && deal.estimated === true);
const confirmed = await must(founder, "POST", `/api/startups/${S}/deals/${deal.id}/capital`, { investorId: lead.id });
ok("founder confirms one investor's capital", confirmed.recipients.find((r: Json) => r.investorId === lead.id).capital === "confirmed");
const portfolio = await must(inv(late), "GET", `/api/investors/${late.id}/deals`);
ok("investor portfolio shows the pledge and estimates", portfolio[0]?.capital === "pledged" && portfolio[0]?.estimated === true, `${euros(portfolio[0]?.invested)} pledged`);

// ---------- 4. the next sale pays out through the split, up to the cap ----------
console.log("\n4. Next sale through the split");
const tiers = after.research.launched as Json[];
const priciest = [...tiers].sort((a, b) => b.price - a.price)[0];
await must(founder, "POST", `/api/startups/${S}/demo-sale`, { productId: priciest.productId });
console.log(`  paying ${priciest.name} (${euros(priciest.price)})…`);
const repaid = await until("the deal to settle", async () => {
  const d = (await must(founder, "GET", `/api/startups/${S}`)).deals.find((x: Json) => x.id === deal.id);
  return d && d.recipients.some((r: Json) => r.received > 0) && d.status === "repaid" && d;
}, 240).catch(() => null);
const final = repaid ?? (await must(founder, "GET", `/api/startups/${S}`)).deals.find((x: Json) => x.id === deal.id);
ok("payouts recorded and labelled estimated", final.recipients.some((r: Json) => r.received > 0) && final.estimated === true, final.recipients.map((r: Json) => euros(r.received)).join(" + "));
ok("split removed on CREEM at the cap", final.status === "repaid", `${euros(final.repayment.repaid)} of ${euros(final.repayment.cap)} cap, status ${final.status}`);
const payout = stream.seen.find((e) => e.type === "split_payout");
ok("investor's stream gets their own payout only", !!payout?.payload.payouts && payout.payload.payouts.every((p: Json) => p.investorId === late.id) && payout.payload.estimated === true);

// ---------- 5. narration and the Conductor ----------
console.log("\n5. Voice");
const events: Json[] = await must(founder, "GET", "/api/events");
const last = events.filter((e) => ["sale", "threshold_crossed", "matched", "deal_opened", "tranche_unlocked", "split_payout", "deal_repaid", "capital_confirmed"].includes(e.type)).slice(-3);
for (const e of last) {
  const line = await call(founder, "POST", "/api/voice/narrate", { eventId: e.id });
  console.log(`  ${e.type}: ${line.status === 204 ? "(no line)" : `"${line.json.say}"`}`);
}
const turn = await fetch(`${API}/api/voice/turn`, {
  method: "POST",
  headers: { "Content-Type": "application/json", "X-Actor": founder },
  body: JSON.stringify({ startupId: S, text: "What killed the companies that tried this before, and is it still a risk for us?" }),
});
const sse = await turn.text();
const said = sse.split("\n").filter((l) => l.startsWith("data:")).map((l) => { try { return JSON.parse(l.slice(5)); } catch { return null; } }).filter(Boolean);
const text = said.filter((d: Json) => d.type === "segment").map((d: Json) => d.say).join(" ").trim();
const sources = said.filter((d: Json) => d.type === "source").length;
ok("Conductor answers with sources", turn.status === 200 && text.length > 0 && sources > 0, `${sources} sources: ${text.slice(0, 260)}${text.length > 260 ? "…" : ""}`);

stream.stop();
if (!args.includes("--keep")) {
  console.log("");
  await arm();
}
console.log(failures.length ? `\n${failures.length} check(s) failed: ${failures.join("; ")}` : "\nAll checks passed.");
process.exit(failures.length ? 1 : 0);
