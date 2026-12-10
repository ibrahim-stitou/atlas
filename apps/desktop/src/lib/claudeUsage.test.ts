import { describe, expect, it } from "vitest";
import {
  addUsage,
  contextWindowOf,
  crossed,
  dailyTotals,
  historyCsv,
  monthSpend,
  parseHistory,
  readModelUsage,
  readRateLimit,
  totalsBy,
  untilText,
} from "./claudeUsage";

const RESULT_USAGE = {
  "claude-haiku-5-5": {
    inputTokens: 2,
    outputTokens: 4,
    cacheReadInputTokens: 649,
    cacheCreationInputTokens: 3279,
    costUSD: 0.00066449,
    contextWindow: 1000000,
    maxOutputTokens: 128000,
  },
};

describe("readModelUsage", () => {
  it("reads tokens, cost and window per model", () => {
    const u = readModelUsage(RESULT_USAGE)["claude-haiku-5-5"];
    expect(u).toEqual({ input: 2, output: 4, cacheRead: 649, cacheWrite: 3279, cost: 0.00066449, contextWindow: 1000000 });
    expect(readModelUsage(null)).toEqual({});
    expect(readModelUsage({ x: 3 })).toEqual({});
  });

  it("finds the context window", () => {
    const models = readModelUsage(RESULT_USAGE);
    expect(contextWindowOf("claude-haiku-5-5", models)).toBe(1_000_000);
    expect(contextWindowOf("claude-opus-5-5", {})).toBe(200_000);
    expect(contextWindowOf("opus[1m]", {})).toBe(1_000_000);
  });
});

describe("readRateLimit", () => {
  const info = {
    status: "allowed_warning",
    resetsAt: 1796934600,
    rateLimitType: "five_hour",
    utilization: 0.93,
    isUsingOverage: false,
    unifiedWindows: {
      five_hour: { utilization: 0.93, resetsAt: 1796934600, status: "allowed_warning" },
      seven_day: { utilization: 0.49, resetsAt: 1797436800, status: "allowed" },
    },
  };

  it("reads both windows", () => {
    const q = readRateLimit(info, 5)!;
    expect(q.fiveHour).toEqual({ percent: 93, resetsAt: 1796934600000, status: "allowed_warning" });
    expect(q.sevenDay?.percent).toBe(49);
    expect(q.status).toBe("allowed_warning");
    expect(q.at).toBe(5);
  });

  it("falls back to the single top-level window", () => {
    const q = readRateLimit({ status: "allowed", utilization: 0.2, rateLimitType: "seven_day", resetsAt: 10 })!;
    expect(q.sevenDay?.percent).toBe(20);
    expect(q.fiveHour).toBeUndefined();
    expect(readRateLimit({ status: "allowed" })).toBeNull();
    expect(readRateLimit(undefined)).toBeNull();
  });

  it("formats the time until reset", () => {
    expect(untilText(null)).toBeNull();
    expect(untilText(1000, 2000)).toBeNull();
    expect(untilText(25 * 60_000, 0)).toBe("25 min");
    expect(untilText(125 * 60_000, 0)).toBe("2 h 05");
    expect(untilText(4 * 86_400_000, 0)).toBe("4 j");
  });
});

describe("history", () => {
  const usage = readModelUsage(RESULT_USAGE);
  const day1 = new Date(2026, 11, 9, 10);
  const day2 = new Date(2026, 11, 10, 18);

  it("accumulates by day, project and model", () => {
    let h = addUsage([], usage, "/p/a", day1);
    h = addUsage(h, usage, "/p/a", day1);
    h = addUsage(h, usage, "/p/b", day2);
    expect(h).toHaveLength(2);
    expect(h[0]).toMatchObject({ day: "2026-12-09", project: "/p/a", requests: 2, input: 4, cacheWrite: 6558 });
    expect(h[0].cost).toBeCloseTo(0.00132898);
    expect(totalsBy(h, "project").map((t) => t.name)).toEqual(["/p/a", "/p/b"]);
    expect(totalsBy(h, "model")[0]).toMatchObject({ name: "claude-haiku-5-5", requests: 3 });
    expect(monthSpend(h, day2)).toBeCloseTo(0.00199347);
    expect(monthSpend(h, new Date(2027, 0, 2))).toBe(0);
  });

  it("skips empty usage and forgets old days", () => {
    expect(addUsage([], { m: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 } }, "/p")).toEqual([]);
    const old = addUsage([], usage, "/p", new Date(2026, 0, 1));
    expect(addUsage(old, usage, "/p", day2).map((r) => r.day)).toEqual(["2026-12-10"]);
  });

  it("totals each day, empty days included", () => {
    const h = addUsage([], usage, "/p", day1);
    const days = dailyTotals(h, 3, day2);
    expect(days.map((d) => d.day)).toEqual(["2026-12-08", "2026-12-09", "2026-12-10"]);
    expect(days[1].tokens).toBe(3934);
    expect(days[2].cost).toBe(0);
  });

  it("parses stored history defensively", () => {
    expect(parseHistory(null)).toEqual([]);
    expect(parseHistory("{oops")).toEqual([]);
    expect(parseHistory('[{"day":"2026-12-10","project":"/p","model":"m","cost":1},{"day":3}]')).toHaveLength(1);
  });

  it("exports CSV with quoted cells", () => {
    const h = addUsage([], usage, 'C:\\a,"b"', day1);
    const csv = historyCsv(h).split("\n");
    expect(csv[0]).toBe("day,project,model,input_tokens,output_tokens,cache_read_tokens,cache_write_tokens,cost_usd,requests");
    expect(csv[1]).toBe('2026-12-09,"C:\\a,""b""",claude-haiku-5-5,2,4,649,3279,0.000664,1');
  });
});

describe("crossed", () => {
  it("fires only when passing the threshold", () => {
    expect(crossed(70, 81, 80)).toBe(true);
    expect(crossed(81, 85, 80)).toBe(false);
    expect(crossed(10, 90, 0)).toBe(false);
  });
});
