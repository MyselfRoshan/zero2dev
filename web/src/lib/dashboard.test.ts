import { describe, expect, it } from "vite-plus/test";
import { groupServices, lastLine, overview, recentActivity, statusSentence, usageSentence } from "./dashboard";
import type { Project, Service } from "./types";

const svc = (o: Partial<Service>): Service =>
  ({
    id: "s",
    name: "s",
    kind: "node",
    command: "",
    args: [],
    settings: {},
    customArgs: false,
    cwd: "",
    env: {},
    port: 0,
    healthPath: "",
    runtimeId: "",
    autostart: false,
    dependsOn: [],
    databaseId: "",
    envFile: "",
    restartOnCrash: false,
    restartLimit: 5,
    restarts: 0,
    state: "stopped",
    pid: 0,
    startedAt: null,
    lastError: "",
    ...o,
  }) as Service;

describe("dashboard overview", () => {
  const services = [
    svc({ id: "a", name: "API", state: "running" }),
    svc({ id: "b", name: "DB", kind: "postgres", state: "running" }),
    svc({ id: "c", name: "Worker", state: "failed" }),
    svc({ id: "d", name: "Caddy", kind: "caddy", state: "stopped" }),
  ];
  const sites = [
    { id: "1", enabled: true },
    { id: "2", enabled: false },
  ] as never[];
  const runtimes = [{ kind: "node" }, { kind: "node" }, { kind: "caddy" }] as never[];
  it("counts what runs", () => {
    const o = overview({ services, sites, runtimes, catalog: [] }, { siteServer: "caddy" });
    expect(o.services).toMatchObject({ total: 4, running: 2, failed: 1 });
    expect(o.databases).toEqual({ total: 1, running: 1 });
    expect(o.sites).toMatchObject({
      total: 2,
      enabled: 1,
      server: "Caddy",
      serverRunning: false,
      serverInstalled: true,
    });
    expect(o.runtimes).toMatchObject({ kinds: 2, versions: 3, updates: 0 });
  });
  it("sums it up in one line", () => {
    const o = overview({ services, sites, runtimes, catalog: [] }, null);
    expect(statusSentence(o)).toBe("2 of 4 services running, 1 failed");
    expect(statusSentence(overview({ services: [], sites: [], runtimes: [], catalog: [] }, null))).toBe(
      "No services yet",
    );
  });
});

describe("usage of everything that runs", () => {
  it("adds up the running services and is empty at rest", () => {
    const MB = 1024 * 1024;
    const run = [
      svc({ id: "a", state: "running", cpu: 3.2, memBytes: 700 * MB }),
      svc({ id: "b", state: "running", cpu: 1, memBytes: 700 * MB }),
      // the last sample of a stopped service does not count
      svc({ id: "c", state: "stopped", cpu: 50, memBytes: 900 * MB }),
    ];
    expect(usageSentence(run)).toBe("4.2 % CPU, 1.4 GB");
    expect(usageSentence([svc({ state: "stopped" })])).toBe("");
    // started a moment ago: nothing is measured yet
    expect(usageSentence([svc({ state: "running", cpu: 0, memBytes: 0 })])).toBe("");
  });
});

describe("services by project", () => {
  const services = [
    svc({ id: "web", name: "Web", dependsOn: ["api"] }),
    svc({ id: "api", name: "API", databaseId: "db" }),
    svc({ id: "db", name: "DB", kind: "postgres" }),
    svc({ id: "docs", name: "Docs" }),
  ];
  const shop = { id: "p1", name: "Shop", serviceIds: ["web", "api", "db"], siteIds: [] } as Project;
  const blog = { id: "p2", name: "Blog", serviceIds: ["db", "gone"], siteIds: [] } as Project;
  it("lists each project's services in the order Start brings them up", () => {
    const g = groupServices([shop, blog], services);
    expect(g.projects[0].services.map((s) => s.id)).toEqual(["db", "api", "web"]);
    // a shared database shows in both, a deleted member in none
    expect(g.projects[1].services.map((s) => s.id)).toEqual(["db"]);
    expect(g.rest.map((s) => s.id)).toEqual(["docs"]);
  });
  it("leaves everything in the rest without projects", () => {
    expect(groupServices([], services).rest).toHaveLength(4);
  });
});

describe("recent activity", () => {
  it("merges services, newest first, and skips unknown ones", () => {
    const by = {
      a: [
        { ts: "2026-11-13T10:00:00Z", stream: "stdout", text: "a1", seq: 1 },
        { ts: "2026-11-13T10:00:03Z", stream: "stderr", text: "a2", seq: 4 },
      ],
      b: [{ ts: "2026-11-13T10:00:02Z", stream: "system", text: "b1", seq: 3 }],
      gone: [{ ts: "2026-11-13T10:00:09Z", stream: "stdout", text: "x", seq: 9 }],
    } as never;
    const r = recentActivity(
      by,
      [
        { id: "a", name: "API" },
        { id: "b", name: "DB" },
      ],
      2,
    );
    expect(r.map((l) => `${l.serviceName}:${l.text}`)).toEqual(["API:a2", "DB:b1"]);
  });
  it("can leave the ordinary output out, however much there is", () => {
    const busy = Array.from({ length: 50 }, (_, i) => ({
      ts: `2026-11-13T10:01:${String(i).padStart(2, "0")}Z`,
      stream: "stdout",
      text: `GET ${i}`,
      seq: 10 + i,
    }));
    const by = { a: [{ ts: "2026-11-13T10:00:00Z", stream: "system", text: "starting", seq: 1 }, ...busy] } as never;
    const r = recentActivity(by, [{ id: "a", name: "API" }], 8, ["system", "stderr"]);
    expect(r.map((l) => l.text)).toEqual(["starting"]);
  });
  it("finds the last non-empty line", () => {
    expect(
      lastLine([
        { ts: "", stream: "stdout", text: "ready" },
        { ts: "", stream: "stdout", text: "  " },
      ])?.text,
    ).toBe("ready");
    expect(lastLine(undefined)).toBeUndefined();
  });
});
