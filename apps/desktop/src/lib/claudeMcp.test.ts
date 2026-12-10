import { describe, expect, it } from "vitest";
import { approveServer, decideServers, projectServers } from "./claudeMcp";

const mcp = JSON.stringify({ mcpServers: { a: { command: "node", args: ["-v"] }, b: { type: "http", url: "https://x/mcp" }, c: { command: "npx" } } });

describe("serveurs MCP du projet", () => {
  it("liste ceux qui attendent une approbation", () => {
    const settings = JSON.stringify({ enabledMcpjsonServers: ["c"], disabledMcpjsonServers: ["b"] });
    expect(projectServers(mcp, settings, [])).toEqual([
      { name: "a", target: "node -v", state: "pending" },
      { name: "b", target: "https://x/mcp", state: "rejected" },
    ]);
    expect(projectServers(mcp, null, ["a", "b", "c"])).toEqual([]);
    expect(projectServers(mcp, '{"enableAllProjectMcpServers": true}', [])).toEqual([]);
    expect(projectServers("{ cassé", null, [])).toEqual([]);
  });

  it("approuve sans perdre les autres réglages", () => {
    const out = JSON.parse(approveServer('{"permissions":{"allow":["Bash(ls)"]},"disabledMcpjsonServers":["b"]}', "b"));
    expect(out).toEqual({ permissions: { allow: ["Bash(ls)"] }, enabledMcpjsonServers: ["b"] });
    expect(JSON.parse(approveServer(null, "a"))).toEqual({ enabledMcpjsonServers: ["a"] });
  });

  it("refuse en retirant des serveurs approuvés", () => {
    expect(JSON.parse(decideServers('{"enabledMcpjsonServers":["a","b"]}', ["b", "c"], false))).toEqual({
      enabledMcpjsonServers: ["a"],
      disabledMcpjsonServers: ["b", "c"],
    });
  });
});
