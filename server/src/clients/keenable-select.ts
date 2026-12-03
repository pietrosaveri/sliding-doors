import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

/**
 * Keenable SELECT: SQL (DuckDB dialect) over live web search results, served
 * as an MCP server. One `select` call runs the searches, reads the pages and
 * extracts fields with an LLM. Needs a Keenable API key; $0.10 per query.
 */
const SELECT_URL = "https://select.keenable.ai/mcp";
/** Rows per follow-up page when a result set is too big to return inline. */
const PAGE = 100;

export interface SelectResult {
  /** The tool's text output (the table, plus an optional result-set note). */
  text: string;
  /** Rows when the table could be parsed. */
  rows: Record<string, string>[];
}

export class KeenableSelect {
  private client: Client | null = null;
  private connecting: Promise<Client> | null = null;

  constructor(private readonly apiKey: string) {}

  /**
   * Runs a query. When the table is too big to return inline, SELECT sends a
   * preview and a result-set id; we then page through that set (up to maxRows).
   */
  async query(sql: string, maxRows = 300): Promise<SelectResult> {
    if (!Number.isInteger(maxRows) || maxRows < 1 || maxRows > 1000) throw new Error("SELECT row limit must be between 1 and 1000");
    const text = await this.call(sql);
    const preview = parsePreview(text);
    if (!preview) return { text, rows: parseRows(text).slice(0, maxRows) };
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(preview.resultSetId)) throw new Error("Invalid SELECT result-set identifier");
    const rows: Record<string, string>[] = [];
    for (let offset = 0; offset < Math.min(preview.totalRows, maxRows); offset += PAGE) {
      const page = parseRows(await this.call(`SELECT * FROM ${preview.resultSetId} LIMIT ${PAGE} OFFSET ${offset}`));
      if (page.length === 0) break;
      rows.push(...page);
    }
    return { text, rows: rows.slice(0, maxRows) };
  }

  private async call(sql: string): Promise<string> {
    const client = await this.connect();
    const result = await client.callTool({ name: "select", arguments: { query: sql } }, undefined, { timeout: 300_000 });
    const text = ((result.content ?? []) as { type: string; text?: string }[])
      .filter((c) => c.type === "text")
      .map((c) => c.text ?? "")
      .join("\n");
    if (result.isError) throw new Error(`Keenable SELECT failed: ${text.slice(0, 500)}`);
    return text;
  }

  async close(): Promise<void> {
    await this.connecting?.catch(() => undefined);
    await this.client?.close();
    this.client = null;
  }

  private async connect(): Promise<Client> {
    if (this.client) return this.client;
    if (!this.connecting) this.connecting = (async () => {
      const client = new Client({ name: "sliding-doors", version: "0.1.0" });
      try {
        await client.connect(new StreamableHTTPClientTransport(new URL(SELECT_URL), { requestInit: { headers: { "X-API-Key": this.apiKey } } }));
        this.client = client;
        return client;
      } catch (error) {
        await client.close().catch(() => undefined);
        throw error;
      }
    })().finally(() => { this.connecting = null; });
    return this.connecting;
  }
}

/** SQL string literal for DuckDB. */
export function sqlString(s: string): string {
  return `'${s.replace(/'/g, "''")}'`;
}

/**
 * Who funded each twin: one row per (twin, investor), with the rounds and one source.
 * Each twin's one-line description keeps namesakes out (another company called "Nile").
 */
export function twinInvestorsQuery(twins: { name: string; about?: string }[]): string {
  const searches = twins.flatMap((t) => [`${t.name} funding round investors`, `${t.name} raises led by`]).map(sqlString);
  const which = twins.map((t) => (t.about ? `${t.name} (${t.about})` : t.name)).join("; ");
  // DuckDB can't GROUP BY next to UNNEST: extract per page, expand the investor lists, then merge.
  return `
WITH rounds AS (
  SELECT SEM_EXTRACT(content, 'name of the startup that raised money') AS company,
         SEM_EXTRACT_ALL(content, 'name of an investor firm or angel that took part in this round') AS investors,
         SEM_EXTRACT(content, 'funding round type') AS round,
         SEM_EXTRACT(content, 'date the round was announced, YYYY-MM') AS announced,
         url AS source
  FROM WEB_SEARCH(${searches.join(", ")})
  WHERE SEM_MATCH(content, ${sqlString(`announces a funding round of one of these exact companies, not a namesake: ${which}; and names its investors`)})
),
pairs AS (
  SELECT company, UNNEST(investors) AS investor, round, announced, source FROM rounds WHERE investors IS NOT NULL
)
SELECT SEM_NORM(company) AS company,
       SEM_NORM(investor, 'merge spellings of the same investor firm; keep different firms apart') AS investor,
       STRING_AGG(DISTINCT round, ', ') AS rounds,
       MIN(announced) AS first_seen,
       ANY_VALUE(source) AS source
FROM pairs
WHERE company IS NOT NULL AND investor IS NOT NULL
GROUP BY SEM_NORM(company), SEM_NORM(investor, 'merge spellings of the same investor firm; keep different firms apart')
ORDER BY company, first_seen
LIMIT 150`;
}

/** A fund's recent deals as reported on the web (one row per startup), to compare with its stated focus. */
export function fundDealsQuery(fundName: string): string {
  const searches = [`${fundName} portfolio`, `${fundName} leads seed round`, `${fundName} invests in`].map(sqlString);
  return `
SELECT SEM_NORM(SEM_EXTRACT(content, 'name of the startup that received the investment')) AS company,
       ANY_VALUE(SEM_EXTRACT(content, 'sector of that startup in two or three words')) AS sector,
       ANY_VALUE(SEM_EXTRACT(content, 'funding round type')) AS round,
       MAX(SEM_EXTRACT(content, 'announcement date, YYYY-MM')) AS announced,
       ANY_VALUE(url) AS source
FROM WEB_SEARCH(${searches.join(", ")}, published_after := '2y')
WHERE SEM_MATCH(content, ${sqlString(`${fundName} invested in a startup`)})
  AND SEM_EXTRACT(content, 'name of the startup that received the investment') IS NOT NULL
GROUP BY SEM_NORM(SEM_EXTRACT(content, 'name of the startup that received the investment'))
ORDER BY announced DESC
LIMIT 50`;
}

/**
 * Parses SELECT's text output: a header line `rows[N]{col1,col2,...}:` followed
 * by one indented CSV line per row. "null" becomes an empty string.
 */
export function parseRows(text: string): Record<string, string>[] {
  const lines = text.split("\n");
  const start = lines.findIndex((l) => /^rows\[\d+\]\{.*\}:\s*$/.test(l.trim()));
  if (start < 0) return [];
  const header = /\{(.*)\}/.exec(lines[start]!)![1]!.split(",");
  const rows: Record<string, string>[] = [];
  for (const line of lines.slice(start + 1)) {
    if (!/^\s/.test(line) || !line.trim()) break;
    const cells = csvCells(line.trim());
    rows.push(Object.fromEntries(header.map((h, i) => [h, cells[i] === "null" || cells[i] === undefined ? "" : cells[i]!])));
  }
  return rows;
}

/** When SELECT returns only a preview: the result set to page through, and its size. */
export function parsePreview(text: string): { resultSetId: string; totalRows: number } | null {
  if (!/^preview:/m.test(text)) return null;
  const id = /^result_set_id:\s*(\S+)/m.exec(text)?.[1];
  const total = Number(/^total_rows:\s*(\d+)/m.exec(text)?.[1] ?? NaN);
  return id && Number.isFinite(total) ? { resultSetId: id, totalRows: total } : null;
}

/** Splits one CSV line; handles quoted cells with commas and doubled quotes. */
function csvCells(line: string): string[] {
  const cells: string[] = [];
  let cur = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cur += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") {
      cells.push(cur);
      cur = "";
    } else cur += ch;
  }
  cells.push(cur);
  return cells;
}
