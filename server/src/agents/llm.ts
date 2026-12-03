import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import type * as z from "zod/v4";

/** The one thing the agents need from a model: JSON that matches a schema. */
export interface Llm {
  json<T>(schema: z.ZodType<T>, request: { system: string; user: string; effort?: "low" | "medium" | "high" }): Promise<T>;
}

export class LlmRefusalError extends Error {}

export class ClaudeLlm implements Llm {
  private readonly client: Anthropic;

  constructor(
    private readonly model: string = "claude-opus-5-5",
    client?: Anthropic,
  ) {
    this.client = client ?? new Anthropic();
  }

  async json<T>(schema: z.ZodType<T>, request: { system: string; user: string; effort?: "low" | "medium" | "high" }): Promise<T> {
    const response = await this.client.beta.messages.parse({
      model: this.model,
      max_tokens: 16000,
      // On a safety decline, the API retries on a fallback model it picks by category.
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: request.effort ?? "medium", format: betaZodOutputFormat(schema) },
      system: request.system,
      messages: [{ role: "user", content: request.user }],
    });
    if (response.stop_reason === "refusal") throw new LlmRefusalError("The model declined this request");
    if (response.parsed_output == null) throw new Error(`No structured output (stop_reason: ${response.stop_reason})`);
    return response.parsed_output as T;
  }
}
