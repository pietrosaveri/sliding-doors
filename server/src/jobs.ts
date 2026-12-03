import { randomUUID } from "node:crypto";
import type { Store } from "./store.js";

/**
 * Background jobs for slow work (research runs, backtests): the HTTP call
 * returns a job id at once, progress goes out as live events
 * (`<kind>_step`, `<kind>_done`) and can be read with `get`.
 *
 * Jobs live in memory: a restart forgets them, but every step saves its own
 * results to the database as it goes, so a new run picks up where it stopped.
 */
export type JobStatus = "queued" | "running" | "done" | "failed";
export type StepStatus = "queued" | "running" | "done" | "skipped" | "failed";

export interface JobStep {
  name: string;
  status: StepStatus;
  /** What the step produced or why it was skipped, e.g. "6 twins". */
  detail: string | null;
  error: string | null;
}

export interface Job {
  id: string;
  kind: string;
  startupId: string | null;
  status: JobStatus;
  steps: JobStep[];
  error: string | null;
  startedAt: number;
  finishedAt: number | null;
}

/** Thrown by a step that chose not to run; the job goes on. */
export class SkipStep extends Error {}

export interface StepContext {
  /** Runs one named step, recording its status; returns its result. A thrown SkipStep marks it skipped. */
  step<T>(name: string, fn: () => Promise<T>, describe?: (result: T) => string): Promise<T | null>;
}

export class JobRunner {
  private readonly jobs = new Map<string, Job>();

  constructor(private readonly store: Store) {}

  /**
   * Starts a job unless one of the same kind is already running for the same
   * startup, in which case that one is returned (so nothing is paid for twice).
   */
  start(kind: string, startupId: string | null, stepNames: string[], run: (ctx: StepContext) => Promise<void>): Job {
    const running = [...this.jobs.values()].find((j) => j.kind === kind && j.startupId === startupId && (j.status === "running" || j.status === "queued"));
    if (running && startupId !== null) return running;

    const job: Job = {
      id: `job_${randomUUID().slice(0, 8)}`,
      kind,
      startupId,
      status: "queued",
      steps: stepNames.map((name) => ({ name, status: "queued", detail: null, error: null })),
      error: null,
      startedAt: Date.now(),
      finishedAt: null,
    };
    this.jobs.set(job.id, job);
    void this.execute(job, run);
    return job;
  }

  get(id: string): Job | null {
    return this.jobs.get(id) ?? null;
  }

  /** Resolves when the job has finished (for scripts and tests). */
  async wait(id: string, pollMs = 50): Promise<Job> {
    for (;;) {
      const job = this.get(id);
      if (!job) throw new Error(`Unknown job ${id}`);
      if (job.status === "done" || job.status === "failed") return job;
      await new Promise((r) => setTimeout(r, pollMs));
    }
  }

  private async execute(job: Job, run: (ctx: StepContext) => Promise<void>): Promise<void> {
    job.status = "running";
    const refs = { startupId: job.startupId ?? undefined };
    const ctx: StepContext = {
      step: async (name, fn, describe) => {
        const step = job.steps.find((s) => s.name === name) ?? pushStep(job, name);
        step.status = "running";
        this.store.emit(`${job.kind}_step`, { jobId: job.id, step: name, status: "running" }, refs);
        try {
          const result = await fn();
          step.status = "done";
          step.detail = describe ? describe(result) : null;
          this.store.emit(`${job.kind}_step`, { jobId: job.id, step: name, status: "done", detail: step.detail }, refs);
          return result;
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          step.status = err instanceof SkipStep ? "skipped" : "failed";
          step[err instanceof SkipStep ? "detail" : "error"] = message;
          this.store.emit(`${job.kind}_step`, { jobId: job.id, step: name, status: step.status, ...(err instanceof SkipStep ? { detail: message } : { error: message }) }, refs);
          if (err instanceof SkipStep) return null;
          throw err;
        }
      },
    };
    try {
      await run(ctx);
      job.status = "done";
    } catch (err) {
      job.status = "failed";
      job.error = err instanceof Error ? err.message : String(err);
      for (const s of job.steps) if (s.status === "queued") s.status = "skipped";
    }
    job.finishedAt = Date.now();
    this.store.emit(`${job.kind}_done`, { jobId: job.id, status: job.status, error: job.error }, refs);
  }
}

function pushStep(job: Job, name: string): JobStep {
  const step: JobStep = { name, status: "queued", detail: null, error: null };
  job.steps.push(step);
  return step;
}
