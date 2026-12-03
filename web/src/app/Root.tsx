import { Auth } from "./Auth";
import { Doors } from "./Doors";
import { InvestorComingSoon } from "./InvestorComingSoon";
import { Landing } from "./Landing";
import { useRoute, useSession } from "./session";
import { StartupApp } from "./StartupApp";
import "./theme.css";

/** Landing → login / sign-up → (doors) → agents → the train world. */
export function Root() {
  const { path, params } = useRoute();
  const session = useSession((s) => s.session);
  let page;
  const inApp = path === "/app" || path.startsWith("/app/");
  // #/app/<tab> (founder). Investors get the coming soon page.
  const [, , tab = ""] = path.split("/");
  if (inApp && session) {
    page =
      session.role === "startup" ? (
        <StartupApp key={session.id} session={session} withAgents={params.has("agents")} tab={tab} />
      ) : (
        // The investor side isn't open yet (InvestorApp stays in the code for later).
        <InvestorComingSoon key={session.id} session={session} />
      );
  } else if (path === "/login" || (inApp && !session)) {
    page = <Auth role={params.get("role") === "investor" ? "investor" : "startup"} mode={params.get("mode") === "login" ? "login" : "signup"} />;
  } else {
    page = <Landing section={path === "/how" ? "how" : path === "/plans" ? "plans" : undefined} />;
  }
  return (
    <>
      {page}
      <Doors />
    </>
  );
}
