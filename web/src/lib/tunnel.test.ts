import { describe, expect, it } from "vite-plus/test";
import {
  DEFAULT_SHARE_HOURS,
  SHARE_HOURS,
  connectorBadge,
  connectorRuns,
  endsAtText,
  hostAndPort,
  hoursLabel,
  joinHostname,
  publicBlocker,
  publicUrl,
  remainingText,
  splitHostname,
  suggestedSubdomain,
  tunnelPhase,
} from "./tunnel";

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

describe("the user's own domain", () => {
  it("has a word and a dot for every state of the connection", () => {
    expect(connectorBadge("off")).toEqual({ word: "Off", dot: "stopped" });
    expect(connectorBadge("connecting")).toEqual({ word: "Connecting", dot: "starting" });
    expect(connectorBadge("connected")).toEqual({ word: "Connected", dot: "running" });
    expect(connectorBadge("failed")).toEqual({ word: "Failed", dot: "failed" });
  });
  it("offers Stop while it runs or tries to, else Start", () => {
    expect((["off", "connecting", "connected", "failed"] as const).map(connectorRuns)).toEqual([
      false,
      true,
      true,
      false,
    ]);
  });
  it("is a link only while the site is started and the domain is connected", () => {
    expect(publicBlocker({ enabled: true }, { state: "connected" })).toBe("");
    expect(publicBlocker({ enabled: false }, { state: "connected" })).toBe("site stopped");
    expect(publicBlocker({ enabled: true }, { state: "connecting" })).toBe("domain not connected");
    expect(publicBlocker({ enabled: true }, null)).toBe("domain not connected");
  });
  it("writes the addresses", () => {
    expect(publicUrl("shop.example.com")).toBe("https://shop.example.com");
    expect(hostAndPort("http://127.0.0.1:8080")).toBe("127.0.0.1:8080");
    expect(hostAndPort("http://127.0.0.1")).toBe("127.0.0.1");
  });
});

describe("a name made of a subdomain and a domain", () => {
  it("puts them together, and an empty subdomain is the domain itself", () => {
    expect(joinHostname("shop", "example.com")).toBe("shop.example.com");
    expect(joinHostname(" Shop. ", "example.com")).toBe("shop.example.com");
    expect(joinHostname("api.shop", "example.com")).toBe("api.shop.example.com");
    expect(joinHostname("", "example.com")).toBe("example.com");
  });
  it("does not double a whole address pasted into the subdomain", () => {
    expect(joinHostname("https://shop.example.com/", "example.com")).toBe("shop.example.com");
    expect(joinHostname("example.com", "example.com")).toBe("example.com");
    expect(joinHostname("myexample.com", "example.com")).toBe("myexample.com.example.com");
  });
  it("takes a saved name apart by the longest domain it lies in", () => {
    const zones = ["example.com", "dev.example.com", "example.org"];
    expect(splitHostname("shop.example.com", zones)).toEqual({ sub: "shop", zone: "example.com" });
    expect(splitHostname("shop.dev.example.com", zones)).toEqual({ sub: "shop", zone: "dev.example.com" });
    expect(splitHostname("example.org", zones)).toEqual({ sub: "", zone: "example.org" });
    expect(splitHostname("shop.example.net", zones)).toBeNull();
    expect(splitHostname("myexample.com", zones)).toBeNull();
  });
  it("starts from the site's own name", () => {
    expect(suggestedSubdomain("shop.localhost")).toBe("shop");
    expect(suggestedSubdomain("api.shop.test")).toBe("api");
  });
});
