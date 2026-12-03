import { useEffect, useRef, useState } from "react";
import { create } from "zustand";
import { host } from "./kit";
import { useSession } from "./session";
import "./conductor.css";

/**
 * The Conductor streams answers to written questions, with grounded sources and scene commands.
 * Uses Server-Sent Events from POST /voice/turn. Founders only for now.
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

interface Source {
  url: string;
  quote: string;
  capturedAt: string | null;
}

interface Turn {
  id: number;
  question: string;
  segments: string[];
  sources: Source[];
  status: string | null;
  error: string | null;
  pending: boolean;
}

const QUESTION_LIMIT = 500;

export function Conductor({ startupId }: { startupId: string }) {
  const session = useSession((s) => s.session);
  const send = useScene((s) => s.send);
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [turns, setTurns] = useState<Turn[]>([]);
  const busy = turns.at(-1)?.pending ?? false;
  const conversation = useRef<string | undefined>(undefined);
  const nextTurn = useRef(0);
  const sending = useRef(false);
  const transcript = useRef<HTMLDivElement>(null);
  const followLatest = useRef(true);

  useEffect(() => {
    const log = transcript.current;
    if (log && followLatest.current) log.scrollTop = log.scrollHeight;
  }, [open, turns]);

  async function ask() {
    const question = text.trim().slice(0, QUESTION_LIMIT);
    if (sending.current || !question) return;
    sending.current = true;
    followLatest.current = true;
    const id = nextTurn.current++;
    setText("");
    setTurns((history) => [...history, { id, question, segments: [], sources: [], status: "Thinking…", error: null, pending: true }]);

    function updateTurn(update: (turn: Turn) => Partial<Turn>) {
      setTurns((history) => history.map((turn) => turn.id === id ? { ...turn, ...update(turn) } : turn));
    }

    try {
      const res = await fetch("/api/voice/turn", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(session ? { "X-Actor": `founder:${session.id}` } : {}) },
        body: JSON.stringify({ startupId, text: question, conversationId: conversation.current }),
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
          handle(block, updateTurn);
        }
      }
    } catch (e) {
      updateTurn(() => ({ error: (e as Error).message }));
    } finally {
      sending.current = false;
      updateTurn(() => ({ pending: false, status: null }));
    }
  }

  function handle(block: string, updateTurn: (update: (turn: Turn) => Partial<Turn>) => void) {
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
      updateTurn(() => ({ status: String(d.text) }));
    } else if (type === "segment") {
      for (const c of (d.scene as SceneCommand[]) ?? []) send(c);
      updateTurn((turn) => ({ segments: [...turn.segments, String(d.say)], status: null }));
    } else if (type === "source") {
      updateTurn((turn) => ({ sources: [...turn.sources, d as unknown as Source] }));
    } else if (type === "done") {
      conversation.current = String(d.conversationId);
    } else if (type === "error") {
      updateTurn(() => ({ error: String(d.error) }));
      conversation.current = undefined;
    }
  }

  return (
    <div className={`conductor ${open ? "open" : ""}`}>
      {open && (
        <div className="conductor-panel" role="dialog" aria-label="Ask the Conductor">
          <b className="conductor-title">The Conductor</b>
          <div
            className="conductor-transcript"
            role="log"
            aria-label="Conversation"
            ref={transcript}
            onScroll={({ currentTarget: log }) => {
              followLatest.current = log.scrollHeight - log.clientHeight - log.scrollTop <= 16;
            }}
          >
            {!turns.length && <p className="muted">Ask about your twins, what changed, or what to do next. Answers quote their sources.</p>}
            {turns.map((turn) => (
              <div key={turn.id} className="conductor-turn">
                <p className="conductor-question">{turn.question}</p>
                {turn.status && <p className="conductor-status">{turn.status}</p>}
                {turn.segments.map((line, i) => <p key={i} className="conductor-say">{line}</p>)}
                {turn.sources.length > 0 && (
                  <div className="conductor-sources">
                    {turn.sources.map((source, i) => (
                      <a key={i} href={source.url} target="_blank" rel="noreferrer" title={`“${source.quote}”`}>
                        {host(source.url)}
                      </a>
                    ))}
                  </div>
                )}
                {turn.error && <p className="action-error" role="alert">{turn.error}</p>}
              </div>
            ))}
          </div>
          <form
            className="conductor-ask"
            onSubmit={(e) => {
              e.preventDefault();
              void ask();
            }}
          >
            <input value={text} onChange={(e) => setText(e.target.value)} aria-label="Your question" placeholder="Got a train of thought?" maxLength={QUESTION_LIMIT} />
            <button className="btn btn-dark btn-sm" disabled={busy || !text.trim()}>
              Ask
            </button>
          </form>
        </div>
      )}
      <button className="conductor-button btn btn-dark" onClick={() => {
        if (!open) followLatest.current = true;
        setOpen(!open);
      }} aria-expanded={open}>
        {open ? "Close" : "Ask the Conductor"}
      </button>
    </div>
  );
}
