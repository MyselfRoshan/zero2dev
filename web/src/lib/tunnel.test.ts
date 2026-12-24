import { describe, expect, it } from "vite-plus/test";
import { DEFAULT_SHARE_HOURS, SHARE_HOURS, endsAtText, hoursLabel, remainingText, tunnelPhase } from "./tunnel";

describe("remainingText", () => {
  const end = "2026-12-01T14:00:00Z";
  const at = (minutesBefore: number) => Date.parse(end) - minutesBefore * 60000;
  it("says the time left in hours and minutes", () => {
    expect(remainingText(end, at(192))).toBe("3 h 12 min");
    expect(remainingText(end, at(120))).toBe("2 h");
    expect(remainingText(end, at(45))).toBe("45 min");
  });
  it("says so when less than a minute is left, or it is over", () => {
    expect(remainingText(end, Date.parse(end) - 30_000)).toBe("less than a minute");
    expect(remainingText(end, Date.parse(end))).toBe("ended");
    expect(remainingText(end, Date.parse(end) + 1000)).toBe("ended");
    expect(remainingText("not a time", 0)).toBe("ended");
  });
});

describe("tunnelPhase", () => {
  it("waits for the daemon to say the address can be looked up", () => {
    expect(tunnelPhase({ state: "starting", ready: false })).toBe("starting");
    expect(tunnelPhase({ state: "running", ready: false })).toBe("waiting");
    expect(tunnelPhase({ state: "running", ready: true })).toBe("ready");
  });
  it("is slow when it has tried for a while, and ready again as soon as it works", () => {
    expect(tunnelPhase({ state: "running", ready: false, problem: "no such host" })).toBe("slow");
    expect(tunnelPhase({ state: "running", ready: true, problem: "" })).toBe("ready");
  });
  it("a failed tunnel is failed, whatever else it says", () => {
    expect(tunnelPhase({ state: "failed", ready: true })).toBe("failed");
  });
});

describe("sharing choices", () => {
  it("offers 1, 4 and 8 hours with 4 as the default", () => {
    expect([...SHARE_HOURS]).toEqual([1, 4, 8]);
    expect(DEFAULT_SHARE_HOURS).toBe(4);
    expect(hoursLabel(1)).toBe("1 hour");
    expect(hoursLabel(4)).toBe("4 hours");
  });
  it("formats a clock time and tolerates a bad one", () => {
    expect(endsAtText("2026-12-01T14:30:00Z")).toMatch(/\d{1,2}:\d{2}/);
    expect(endsAtText("nope")).toBe("");
  });
});
