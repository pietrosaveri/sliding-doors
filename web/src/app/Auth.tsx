import { useEffect, useRef, useState } from "react";
import { useDoors } from "./Doors";
import { call, go, useSession, type Role } from "./session";
import { OURS, TrainSide } from "./TrainSide";

/** Investors get their own train colours: deep slate with gold, where founders ride our orange one. */
const INVESTOR_TRAIN = { body: "#3B4266", accent: "#F2C14E" };
import "./auth.css";

import { COUNTRIES } from "./countries";


function InvestorCountries() {
  const [selected, setSelected] = useState<string[]>([]);
  const menu = useRef<HTMLDetailsElement>(null);

  useEffect(() => {
    const closeOutside = (event: PointerEvent) => {
      if (menu.current?.open && !menu.current.contains(event.target as Node)) menu.current.open = false;
    };
    document.addEventListener("pointerdown", closeOutside);
    return () => document.removeEventListener("pointerdown", closeOutside);
  }, []);

  return (
    <div className="field">
      <span className="country-label" id="countries-label">Countries</span>
      <details className="country-menu" ref={menu} onKeyDown={(event) => {
        if (event.key === "Escape" && menu.current?.open) {
          menu.current.open = false;
          menu.current.querySelector("summary")?.focus();
        }
      }}>
        <summary aria-labelledby="countries-label countries-value">
          <span id="countries-value">{selected.length ? COUNTRIES.filter(([code]) => selected.includes(code)).map(([, name]) => name).join(", ") : "Any country"}</span>
        </summary>
        <div className="country-options" role="group" aria-labelledby="countries-label">
          {COUNTRIES.map(([code, name]) => (
            <label key={code}>
              <input type="checkbox" name="countries" value={code} checked={selected.includes(code)}
                onChange={(event) => setSelected(event.target.checked ? [...selected, code] : selected.filter((item) => item !== code))} />
              {name}
            </label>
          ))}
        </div>
      </details>
    </div>
  );
}

interface Account {
  id: string;
  name: string | null;
  codename?: string;
}

/** Sign up or log in, as a startup or an investor. Demo identity: pick your account, no password. */
/** Role and mode live in the URL (#/login?role=…&mode=…), so every link to this page just works. */
export function Auth({ role, mode }: { role: Role; mode: "signup" | "login" }) {
  const show = (next: { role?: Role; mode?: "signup" | "login" }) => location.replace(`#/login?role=${next.role ?? role}&mode=${next.mode ?? mode}`);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [chosen, setChosen] = useState("");
  const signIn = useSession((s) => s.signIn);
  const through = useDoors((s) => s.through);

  // Coming from further down the landing: start at the top.
  useEffect(() => {
    window.scrollTo(0, 0);
  }, []);

  useEffect(() => {
    setError(null);
    if (mode !== "login") return;
    call<Account[]>(role === "startup" ? "/startups" : "/investors")
      .then((list) => {
        setAccounts(list);
        setChosen(list[0]?.id ?? "");
      })
      .catch((e: Error) => setError(e.message));
  }, [role, mode]);

  const enter = (id: string, name: string) => {
    signIn({ role, id, name });
    through(role === "startup" ? "Next stop: your train" : "Next stop: your station", () => go("#/app?agents=1"), role);
  };

  async function submit(form: FormData) {
    setBusy(true);
    setError(null);
    try {
      if (mode === "login") {
        const a = accounts.find((x) => x.id === chosen);
        if (!a) throw new Error("Choose your account");
        enter(a.id, a.name ?? a.codename ?? "");
        return;
      }
      if (role === "startup") {
        const s = await call<{ id: string; name: string }>("/startups", {
          body: { name: form.get("name"), oneLiner: form.get("oneLiner"), sector: form.get("sector"), country: form.get("country") },
        });
        enter(s.id, s.name);
      } else {
        const list = (v: FormDataEntryValue | null) => String(v ?? "").split(",").map((x) => x.trim()).filter(Boolean);
        const minMrr = Number(form.get("minMrr") || 0) * 100;
        const inv = await call<{ id: string; name: string }>("/investors", {
          body: { name: form.get("name"), thesis: { sectors: list(form.get("sectors")), countries: form.getAll("countries"), ...(minMrr ? { minMrr } : {}) } },
        });
        enter(inv.id, inv.name);
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={`sd auth auth-${role}`}>
      {/* The card first, standing on the rails; below it one full-width band: the train from the left, the logo above it. */}
      <div className="auth-stage">
        <a className="big-logo" href="#/" aria-label="Sliding Doors, home">
          <img src="/images/logo.svg" alt="Sliding Doors" />
        </a>
        <form
          className={`auth-card card auth-card-${mode}`}
          onSubmit={(e) => {
            e.preventDefault();
            void submit(new FormData(e.currentTarget));
          }}
        >
          <div className="seg" role="tablist" aria-label="I am">
            {(["startup", "investor"] as const).map((r) => (
              <button type="button" key={r} className={role === r ? "on" : ""} onClick={() => show({ role: r })}>
                {r === "startup" ? "Startup" : "Investor"}
              </button>
            ))}
          </div>
          <h1 className="display-lg">
            {mode === "signup" ? (role === "startup" ? "Board your train" : "Open your station") : "Welcome back"}
          </h1>
          <p className="auth-quote">
            {role === "startup"
              ? "Four lines about your startup. Our agents do the rest."
              : mode === "login"
                ? "Get alerts when startup sales meet your criteria."
                : "Tell us what you invest in. We ring when a startup's sales cross your bar."}
          </p>

          {mode === "login" ? (
            <div className="field">
              <label htmlFor="account">{role === "startup" ? "Your startup" : "Your fund"}</label>
              <select id="account" value={chosen} onChange={(e) => setChosen(e.target.value)}>
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name ?? a.codename ?? a.id}
                  </option>
                ))}
              </select>
              <span className="hint">Demo login: choose your account, no password.</span>
            </div>
          ) : role === "startup" ? (
            <>
              <div className="field">
                <label htmlFor="name">Startup name</label>
                <input id="name" name="name" required placeholder="Studiolo" />
              </div>
              <div className="field">
                <label htmlFor="oneLiner">What it does, in one line</label>
                <input id="oneLiner" name="oneLiner" required placeholder="On-brand AI headshots for companies, made from a few selfies" />
                <span className="hint">Our agents search for twins with this line: be concrete.</span>
              </div>
              <div className="field">
                <label htmlFor="sector">Sector</label>
                <input id="sector" name="sector" required placeholder="AI" />
              </div>
              <div className="field">
                <label htmlFor="country">Country</label>
                <select id="country" name="country" defaultValue="IT">
                  {COUNTRIES.map(([code, label]) => (
                    <option key={code} value={code}>
                      {label}
                    </option>
                  ))}
                </select>
              </div>
            </>
          ) : (
            <>
              <div className="field">
                <label htmlFor="name">Fund or angel name</label>
                <input id="name" name="name" required placeholder="Navigli Angels" />
              </div>
              <div className="field">
                <label htmlFor="sectors">Sectors you invest in</label>
                <input id="sectors" name="sectors" placeholder="AI, SaaS" />
                <span className="hint">Separate with commas.</span>
              </div>
              <InvestorCountries />
              <div className="field">
                <label htmlFor="minMrr">Minimum verified MRR (€)</label>
                <input id="minMrr" name="minMrr" type="number" min="0" placeholder="2000" />
              </div>
            </>
          )}

          {error && <p className="auth-error">{error}</p>}
          <button className={`btn ${role === "startup" ? "btn-primary" : "btn-dark"} auth-submit`} disabled={busy}>
            {busy ? (mode === "signup" && role === "startup" ? "Opening your CREEM store…" : "One moment…") : mode === "signup" ? "All aboard" : "Log in"}
          </button>
          <p className="auth-switch">
            {mode === "signup" ? "Already on board?" : "New here?"}{" "}
            <button type="button" onClick={() => show({ mode: mode === "signup" ? "login" : "signup" })}>
              {mode === "signup" ? "Log in" : "Sign up"}
            </button>
          </p>
        </form>
        <div className="auth-band">
          <TrainSide fit="close" noseAt={0.47} bob={mode !== "signup"} setback={mode === "signup" ? 0.7 : 0} colors={role === "startup" ? OURS : INVESTOR_TRAIN} className="auth-rails" />
        </div>
      </div>
    </div>
  );
}
