import { describe, expect, it, vi } from "vitest";
import { KeenableSelect } from "../../src/clients/keenable-select.js";

/** Stub the MCP transport boundary: exercise pagination without paid calls. */
describe("SELECT paging safety", () => {
  const stub = () => {
    const select = new KeenableSelect("test");
    const call = vi.spyOn(select as unknown as { call(sql: string): Promise<string> }, "call");
    return { select, call };
  };
  it("caps inline rows and rejects invalid row limits before making a call", async () => {
    const { select, call } = stub();
    call.mockResolvedValue("rows[3]{name}:\n  a\n  b\n  c");
    expect((await select.query("query", 2)).rows).toEqual([{ name: "a" }, { name: "b" }]);
    await expect(select.query("query", 0)).rejects.toThrow("row limit");
    expect(call).toHaveBeenCalledTimes(1);
  });
  it("never interpolates an untrusted result-set SQL expression", async () => {
    const { select, call } = stub();
    call.mockResolvedValue("result_set_id: r1;DROP_TABLE\ntotal_rows: 5\npreview:\n");
    await expect(select.query("query")).rejects.toThrow("result-set identifier");
    expect(call).toHaveBeenCalledTimes(1);
  });
  it("pages valid result sets and applies the requested final limit", async () => {
    const { select, call } = stub();
    call.mockResolvedValueOnce("result_set_id: r1\ntotal_rows: 300\npreview:\n");
    call.mockResolvedValue("rows[2]{name}:\n  a\n  b");
    expect((await select.query("query", 2)).rows).toHaveLength(2);
    expect(call).toHaveBeenLastCalledWith("SELECT * FROM r1 LIMIT 100 OFFSET 0");
  });
});
