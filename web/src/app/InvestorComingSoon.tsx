import { go, type Session } from "./session";
import { Profile } from "./StartupApp";
import "./shell.css";
import "./coming-soon.css";

/** The investor side, after login: not open yet. */
export function InvestorComingSoon({ session }: { session: Session }) {
  return (
    <div className="sd shell">
      <header className="topbar">
        <a href="#/" className="topbar-logo">
          <img src="/images/logo.svg" alt="Sliding Doors" />
        </a>
        <Profile session={session} />
      </header>
      <main className="soon">
        <div className="soon-body">
          <span className="badge">Investors</span>
          <h1 className="display-lg">Coming soon</h1>
          <p className="body-lg">
            Welcome, {session.name}. The investor side is on its way: startups whose revenue is verified sale by sale, matched to your thesis, anonymous until both
            sides say yes.
          </p>
          <div className="soon-actions">
            <button className="btn btn-primary" onClick={() => go("#/")}>
              Back to home
            </button>
          </div>
        </div>
      </main>
    </div>
  );
}
