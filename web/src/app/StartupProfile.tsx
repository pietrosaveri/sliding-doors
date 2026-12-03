import { useRef, useState, type FormEvent, type ReactNode } from "react";
import { COUNTRIES } from "./countries";
import { eur, useLive, useLoad } from "./kit";
import { call, useSession, type Session } from "./session";
import type { StartupFull } from "./types";

function TrainPortrait() {
  return <img src="/images/startup-train-front.png" className="train-portrait" width="144" height="144" alt="" />;
}

export function StartupProfile({ session, children }: { session: Session; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const { data, error, reload } = useLoad<StartupFull>(open ? `/startups/${session.id}` : null);
  const traction = data?.traction;
  return (
    <div className="profile">
      <button type="button" className="avatar founder-avatar" aria-label="Startup profile" aria-haspopup="dialog"
        aria-expanded={open} onClick={() => { setOpen(true); dialog.current?.showModal(); }}>
        <TrainPortrait />
      </button>
      <dialog ref={dialog} className="startup-drawer sd" aria-labelledby="profile-title"
        onClose={() => { setOpen(false); setEditing(false); }}
        onClick={(event) => {
          if (event.target === dialog.current && event.clientX < dialog.current.getBoundingClientRect().left) dialog.current.close();
        }}>
        {open && <>
          <div className="drawer-heading">
            <h2 id="profile-title">Startup profile</h2>
            <button type="button" className="drawer-icon" aria-label="Close profile" onClick={() => dialog.current?.close()}>×</button>
          </div>
          <div className="profile-head">
            <div className="avatar big founder-avatar"><TrainPortrait /></div>
            <div><b>{data?.name ?? session.name}</b><span>{data && [data.sector, data.country].join(" · ")}</span></div>
            {data && !editing && <button type="button" className="drawer-icon edit-profile" aria-label="Edit startup profile" title="Edit profile" onClick={() => setEditing(true)}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
                <path d="m4 16-1 5 5-1L20 8l-4-4L4 16ZM14 6l4 4" strokeLinejoin="round" />
              </svg>
            </button>}
          </div>
          {error && <p role="alert">{error} <button className="chip" onClick={reload}>Retry</button></p>}
          {!data && !error && <p>Loading profile…</p>}
          {data && <>
            {editing ? <ProfileEditor startup={data} onCancel={() => setEditing(false)} onSaved={(name) => {
              useSession.getState().signIn({ ...session, name });
              useLive.setState((s) => ({ version: s.version + 1 }));
              setEditing(false);
            }} /> : <p className="profile-line">{data.oneLiner}</p>}
            <dl className="profile-facts">
              <div><dt>Anonymous investor alias</dt><dd>{data.codename}</dd></div>
              <div><dt>Monthly recurring revenue</dt><dd>{traction ? eur(traction.mrr, traction.currency) : "No revenue data yet"}</dd></div>
              <div><dt>Revenue, last 12 months</dt><dd>{traction ? eur(traction.totalRevenue, traction.currency) : "No revenue data yet"}</dd></div>
            </dl>
          </>}
          {children}
        </>}
      </dialog>
    </div>
  );
}

function ProfileEditor({ startup, onCancel, onSaved }: { startup: StartupFull; onCancel: () => void; onSaved: (name: string) => void }) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const body = Object.fromEntries(new FormData(event.currentTarget));
    setSaving(true);
    setError("");
    try {
      const result = await call<{ name: string }>(`/startups/${startup.id}/profile`, { method: "PUT", body });
      onSaved(result.name);
    } catch (cause) {
      setError((cause as Error).message);
      setSaving(false);
    }
  }
  return <form className="profile-editor" onSubmit={save}>
    <label className="field">Startup name<input name="name" required defaultValue={startup.name ?? ""} autoFocus /></label>
    <label className="field">Description<textarea name="oneLiner" required rows={5} defaultValue={startup.oneLiner ?? ""} /></label>
    <label className="field">Sector<input name="sector" required defaultValue={startup.sector} /></label>
    <label className="field">Country<select name="country" defaultValue={startup.country}>
      {!COUNTRIES.some(([code]) => code === startup.country) && <option>{startup.country}</option>}
      {COUNTRIES.map(([code, name]) => <option key={code} value={code}>{name}</option>)}
    </select></label>
    {error && <p role="alert">{error}</p>}
    <div className="editor-actions">
      <button className="btn btn-primary btn-sm" disabled={saving}>{saving ? "Saving…" : "Save changes"}</button>
      <button className="btn btn-soft btn-sm" type="button" disabled={saving} onClick={onCancel}>Cancel</button>
    </div>
  </form>;
}
