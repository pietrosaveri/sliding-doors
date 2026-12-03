import { useRef, useState } from "react";
import { create } from "zustand";
import { host } from "./kit";
import { useSession } from "./session";
import "./conductor.css";

/**
 * The Conductor: ask a question by voice or text; the answer streams back as
 * captions with grounded sources, spoken by the browser, and moves the scene
 * (POST /voice/turn, Server-Sent Events). Founders only for now.
 */
export type SceneCommand =
  | { type: "focus_twin"; twin: string }
  | { type: "highlight_signal"; index: number }
  | { type: "set_year"; year: number }
  | { type: "play_history" }
  | { type: "follow_train"; seconds: number }
  | { type: "open_office" }
  | { type: "ring_station"; investorId: string }
  | { type: "reset_camera" };

/** Scene commands for whoever shows the scene (the founder app routes them to the story). */
export const useScene = create<{ command: SceneCommand | null; n: number; send: (c: SceneCommand) => void }>((set, get) => ({
  command: null,
  n: 0,
  send: (command) => set({ command, n: get().n + 1 }),
}));

/** Spoken output, on or off for the whole app. */
export const useVoice = create<{ on: boolean; toggle: () => void }>((set, get) => ({ on: false, toggle: () => set({ on: !get().on }) }));

export function speak(text: string) {
  if (!useVoice.getState().on || !("speechSynthesis" in window)) return;
  const u = new SpeechSynthesisUtterance(text);
  u.lang = "en-GB";
  window.speechSynthesis.speak(u);
}

interface Segment {
  say: string;
}
interface Source {
  url: string;
  quote: string;
  capturedAt: string | null;
}

export function Conductor({ startupId }: { startupId: string }) {
  const session = useSession((s) => s.session);
  const voice = useVoice();
  const send = useScene((s) => s.send);
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [segments, setSegments] = useState<Segment[]>([]);
  const [sources, setSources] = useState<Source[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [listening, setListening] = useState(false);
  const conversation = useRef<string | undefined>(undefined);

  async function ask(question: string) {
    if (!question.trim()) return;
    setBusy(true);
    setError(null);
    setSegments([]);
    setSources([]);
    setStatus("Thinking…");
    try {
      const res = await fetch("/api/voice/turn", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(session ? { "X-Actor": `founder:${session.id}` } : {}) },
        body: JSON.stringify({ startupId, text: question.slice(0, 500), conversationId: conversation.current }),
      });
      if (!res.ok || !res.body) throw new Error((await res.json().catch(() => ({ error: res.statusText }))).error ?? res.statusText);
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let cut;
        while ((cut = buffer.indexOf("\n\n")) >= 0) {
          const block = buffer.slice(0, cut);
          buffer = buffer.slice(cut + 2);
          handle(block);
        }
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
      setStatus(null);
    }
  }

  function handle(block: string) {
    const event = /^event: (.*)$/m.exec(block)?.[1];
    const data = block
      .split("\n")
      .filter((l) => l.startsWith("data:"))
      .map((l) => l.slice(5).trimStart())
      .join("\n");
    if (!data) return;
    const d = JSON.parse(data) as Record<string, unknown>;
    const type = (d.type as string) ?? event;
    if (type === "status") {
      setStatus(String(d.text));
      speak(String(d.text));
    } else if (type === "segment") {
      for (const c of (d.scene as SceneCommand[]) ?? []) send(c);
      setSegments((s) => [...s, { say: String(d.say) }]);
      setStatus(null);
      speak(String(d.say));
    } else if (type === "source") {
      setSources((s) => [...s, d as unknown as Source]);
    } else if (type === "done") {
      conversation.current = String(d.conversationId);
    } else if (type === "error") {
      setError(String(d.error));
      conversation.current = undefined;
    }
  }

  function listen() {
    const Rec = (window as unknown as { SpeechRecognition?: new () => SpeechRec; webkitSpeechRecognition?: new () => SpeechRec }).SpeechRecognition ?? (window as unknown as { webkitSpeechRecognition?: new () => SpeechRec }).webkitSpeechRecognition;
    if (!Rec) {
      setError("This browser can't listen: type your question.");
      return;
    }
    const rec = new Rec();
    rec.lang = "en-GB";
    rec.onresult = (e) => {
      const said = e.results[0]?.[0]?.transcript ?? "";
      setText(said);
      void ask(said);
    };
    rec.onend = () => setListening(false);
    setListening(true);
    rec.start();
  }

  return (
    <div className={`conductor ${open ? "open" : ""}`}>
      {open && (
        <div className="conductor-panel" role="dialog" aria-label="Ask the Conductor">
          <div className="conductor-head">
            <b>The Conductor</b>
            <button className={`chip ${voice.on ? "on" : ""}`} onClick={voice.toggle}>
              Voice {voice.on ? "on" : "off"}
            </button>
          </div>
          {!segments.length && !busy && !error && <p className="muted">Ask about your twins, what changed, or what to do next. Answers quote their sources.</p>}
          {status && <p className="conductor-status">{status}</p>}
          {segments.map((s, i) => (
            <p key={i} className="conductor-say">
              {s.say}
            </p>
          ))}
          {sources.length > 0 && (
            <div className="conductor-sources">
              {sources.map((s, i) => (
                <a key={i} href={s.url} target="_blank" rel="noreferrer" title={`“${s.quote}”`}>
                  {host(s.url)}
                </a>
              ))}
            </div>
          )}
          {error && <p className="action-error">{error}</p>}
          <form
            className="conductor-ask"
            onSubmit={(e) => {
              e.preventDefault();
              void ask(text);
            }}
          >
            <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Who tried this before us?" disabled={busy} />
            <button type="button" className={`btn btn-soft btn-sm ${listening ? "listening" : ""}`} onClick={listen} disabled={busy} aria-label="Speak">
              {listening ? "Listening…" : "Speak"}
            </button>
            <button className="btn btn-dark btn-sm" disabled={busy || !text.trim()}>
              Ask
            </button>
          </form>
        </div>
      )}
      <button className="conductor-button btn btn-dark" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        {open ? "Close" : "Ask the Conductor"}
      </button>
    </div>
  );
}

interface SpeechRec {
  lang: string;
  onresult: (e: { results: { [i: number]: { [j: number]: { transcript: string } } } }) => void;
  onend: () => void;
  start: () => void;
}
