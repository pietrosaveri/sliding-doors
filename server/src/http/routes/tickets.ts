import type { Hono } from "hono";
import * as z from "zod/v4";
import type { AgentDesk } from "../../agents/agent-desk.js";
import { codename } from "../../agents/matchmaker.js";
import type { TicketDesk } from "../../agents/ticket-desk.js";
import { PLANS, type PlanSide } from "../../domain/plans.js";
import { ticketView } from "../../domain/ticket.js";
import type { Store } from "../../store.js";
import { actorFor, requireFounder } from "../auth.js";
import { HttpError, requireStartup } from "../helpers.js";

const Investor = z.object({ investorId: z.string().min(1) });
const Startup = z.object({ startupId: z.string().min(1) });
const RespondToIntro = Investor.extend({ accept: z.boolean() });
const RespondToInvite = Startup.extend({ accept: z.boolean() });
const SeasonCheckout = z.object({ plan: z.literal("season") });

export function registerTicketRoutes(app: Hono, store: Store, tickets: TicketDesk, desk: AgentDesk | null, demo: boolean, autoAcceptInvites = false): void {
  app.post("/api/investors/:id/intro", async (c) => {
    const { startupId } = Startup.parse(await c.req.json());
    const { match, ticket } = await tickets.send(c.req.param("id"), startupId, "investor_to_startup");
    return c.json({ match, ticket: ticketView(ticket) });
  });

  app.post("/api/startups/:id/intro/respond", async (c) => {
    const { investorId, accept } = RespondToIntro.parse(await c.req.json());
    const { match, ticket } = tickets.respond(investorId, c.req.param("id"), "investor_to_startup", accept);
    return c.json({ match, ticket: ticketView(ticket) });
  });

  app.post("/api/startups/:id/invite", async (c) => {
    const { investorId } = Investor.parse(await c.req.json());
    const startupId = c.req.param("id");
    const sent = await tickets.send(investorId, startupId, "startup_to_investor");
    // With auto-accept, the investor says yes as soon as the invitation arrives: the fare is spent and the match is made.
    const { match, ticket } = autoAcceptInvites && sent.ticket.status === "requested" ? tickets.respond(investorId, startupId, "startup_to_investor", true) : sent;
    return c.json({ match, ticket: ticketView(ticket) });
  });

  app.post("/api/investors/:id/invite/respond", async (c) => {
    const { startupId, accept } = RespondToInvite.parse(await c.req.json());
    const { match, ticket } = tickets.respond(c.req.param("id"), startupId, "startup_to_investor", accept);
    return c.json({ match, ticket: ticketView(ticket) });
  });

  app.get("/api/investors/:id/tickets", (c) => {
    const id = c.req.param("id");
    if (!store.getInvestor(id)) throw new HttpError(404, "Unknown investor");
    return c.json(store.listTicketsForInvestor(id).map((ticket) => ({ ...ticketView(ticket), codename: codename(ticket.startupId) })));
  });

  app.get("/api/startups/:id/tickets", (c) => {
    const id = c.req.param("id");
    requireFounder(c, id);
    requireStartup(store, id);
    return c.json(store.listTicketsForStartup(id).map((ticket) => ({
      ...ticketView(ticket), investorName: store.getInvestor(ticket.investorId)!.name,
    })));
  });

  app.get("/api/plans", (c) => c.json(PLANS));
  for (const [resource, side] of [["startups", "founder"], ["investors", "investor"]] as const) {
    app.get(`/api/${resource}/:id/wallet`, async (c) => {
      const id = c.req.param("id");
      if (side === "founder") {
        requireFounder(c, id);
        requireStartup(store, id);
      } else if (!store.getInvestor(id)) {
        throw new HttpError(404, "Unknown investor");
      }
      return c.json(await tickets.wallet({ id, side }));
    });
    app.post(`/api/${resource}/:id/credits/checkout`, async (c) => {
      return c.json({ checkoutUrl: await requirePayments(desk).checkoutFor(c.req.param("id"), side) });
    });
    app.post(`/api/${resource}/:id/plan/checkout`, async (c) => {
      SeasonCheckout.parse(await c.req.json());
      return c.json({ checkoutUrl: await requirePayments(desk, side).checkoutSeason({ id: c.req.param("id"), side }) });
    });
  }

  app.post("/api/demo/expire-tickets", async (c) => {
    if (!demo) throw new HttpError(403, "Ticket expiration for rehearsals is available only in test mode");
    if (actorFor(c)?.role === "investor") throw new HttpError(403, "Only founders can expire demo tickets");
    return c.json({ returned: await tickets.sweep(true) });
  });
}

function requirePayments(desk: AgentDesk | null, side?: PlanSide): AgentDesk {
  if (!desk || (side && !desk.hasSeasonProduct(side))) throw new HttpError(503, "CREEM checkout is unavailable");
  return desk;
}
