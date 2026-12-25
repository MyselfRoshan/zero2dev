import { describe, expect, it } from "vite-plus/test";
import { buildCommands, highlight, searchCommands, suggestedSections, type PaletteData } from "./palette";
import type { Project, Runtime, Service, Site, Tunnel } from "./types";

const svc = (o: Partial<Service>): Service =>
  ({
    kind: "node",
    args: [],
    cwd: "C:\\work\\x",
    port: 0,
    state: "stopped",
    dependsOn: [],
    databaseId: "",
    ...o,
  }) as Service;

const data: PaletteData = {
  services: [
    svc({ id: "api", name: "Shop API", kind: "php", port: 8000, state: "running" }),
    svc({ id: "web", name: "Shop web", port: 5173 }),
    svc({ id: "db", name: "MariaDB", kind: "mariadb", cwd: "", port: 3306, state: "running" }),
    svc({ id: "job", name: "Worker", kind: "custom", state: "failed" }),
  ],
  projects: [{ id: "p1", name: "Shop", serviceIds: ["db", "api", "web"], siteIds: ["s1"] } as Project],
  sites: [
    { id: "s1", name: "Shop", domain: "shop.localhost", enabled: true, url: "https://shop.localhost:8443" } as Site,
    { id: "s2", name: "Docs", domain: "docs.localhost", enabled: false, url: "http://docs.localhost:8080" } as Site,
  ],
  runtimes: [
    { id: "r1", kind: "node", version: "26.13.1", default: true } as Runtime,
    { id: "r2", kind: "vscode", version: "1.145.0", default: true } as Runtime,
    { id: "r3", kind: "heidisql", version: "12.22", default: true } as Runtime,
  ],
};
const all = buildCommands(data);
const labels = (q: string, n = 40) => searchCommands(all, q, n).map((c) => c.label);
const has = (id: string) => all.some((c) => c.id === id);

describe("what the search offers", () => {
  it("only what can be done with a service right now", () => {
    // running: stop, restart and open it, but not start or edit
    expect(["svc:api:stop", "svc:api:restart", "svc:api:open", "svc:api:logs"].every(has)).toBe(true);
    expect(["svc:api:start", "svc:api:edit"].some(has)).toBe(false);
    // stopped: start and edit, nothing to open in the browser yet
    expect(["svc:web:start", "svc:web:edit"].every(has)).toBe(true);
    expect(["svc:web:stop", "svc:web:restart", "svc:web:open"].some(has)).toBe(false);
  });
  it("opens apps in an editor and databases in a database tool", () => {
    expect(has("svc:api:editor:vscode")).toBe(true);
    expect(has("svc:db:editor:vscode")).toBe(false);
    expect(has("svc:db:dbtool:heidisql")).toBe(true);
    // a database is not a web page
    expect(has("svc:db:open")).toBe(false);
  });
  it("starts and stops a project that runs in part", () => {
    expect(has("prj:p1:start") && has("prj:p1:stop")).toBe(true);
  });
  it("opens a site that is on and switches on one that is off", () => {
    expect(has("site:s1:open") && has("site:s1:stop")).toBe(true);
    expect(has("site:s2:open")).toBe(false);
    expect(has("site:s2:start")).toBe(true);
  });
  it("shares a site through its dialog, and ends that at once", () => {
    expect(all.find((c) => c.id === "site:s1:share")?.run).toEqual({ type: "go", href: "#/sites?share=s1" });
    expect(has("site:s2:share")).toBe(false); // it is switched off
    const shared = buildCommands({ ...data, tunnels: [{ siteId: "s1" } as Tunnel] }).map((c) => c.id);
    expect(shared).toContain("site:s1:unshare");
    expect(shared).not.toContain("site:s1:share");
  });
  it("installs what is missing and manages what is there", () => {
    expect(all.find((c) => c.id === "rt:node")?.label).toBe("Manage Node.js");
    expect(all.find((c) => c.id === "rt:python")?.label).toBe("Install Python");
  });
  it("has one id per command", () => {
    expect(new Set(all.map((c) => c.id)).size).toBe(all.length);
  });
});

describe("finding", () => {
  it("puts the thing itself before what can be done with it", () => {
    expect(labels("shop api")[0]).toBe("Shop API");
    expect(labels("shop", 6)).toEqual(["Shop", "Shop API", "Shop web", "Start Shop", "Stop Shop", "Stop Shop API"]);
  });
  it("matches every word, in any order", () => {
    expect(labels("stop api")[0]).toBe("Stop Shop API");
    expect(labels("api stop")[0]).toBe("Stop Shop API");
    expect(labels("stop api nothing")).toEqual([]);
  });
  it("finds a page by what it is about, and a framework by its name", () => {
    expect(labels("certificate")[0]).toBe("Address settings");
    expect(labels("port 443")[0]).toBe("Address settings");
    expect(labels(".test").slice(0, 2)).toContain("Address settings");
    expect(labels("hosts file")[0]).toBe("Address settings");
    expect(labels("download proxy")[0]).toBe("Settings");
    expect(labels("gobin")[0]).toBe("Environment");
    expect(labels("laravel")[0]).toBe("New project from a framework");
    expect(labels("zero2dev.json")[0]).toBe("Import a project");
  });
  it("finds a runtime's row whether it is installed or not", () => {
    expect(labels("install python")[0]).toBe("Install Python");
    expect(labels("install node")[0]).toBe("Manage Node.js");
  });
  it("finds a service by its port and forgives missing letters", () => {
    expect(labels("5173")).toContain("Shop web");
    expect(labels("shpweb")[0]).toBe("Shop web");
  });
  it("has nothing for an empty query or nonsense", () => {
    expect(labels("  ")).toEqual([]);
    expect(labels("qqqq")).toEqual([]);
  });
  it("marks what matched, at the start of a word where it can", () => {
    expect(highlight("Stop Shop API", "sho")).toEqual([
      { text: "Stop ", hit: false },
      { text: "Sho", hit: true },
      { text: "p API", hit: false },
    ]);
    expect(highlight("Logs", "")).toEqual([{ text: "Logs", hit: false }]);
  });
});

describe("before typing", () => {
  it("offers projects first, then services with the failed ones on top", () => {
    const s = suggestedSections(all);
    expect(s.map((x) => x.title)).toEqual(["Projects", "Services", "Create", "Go to"]);
    expect(s[0].items.map((c) => c.label)).toEqual(["Start Shop", "Stop Shop"]);
    expect(s[1].items[0].label).toBe("Worker");
  });
  it("leaves out what does not exist yet", () => {
    const s = suggestedSections(buildCommands({ services: [], projects: [], sites: [], runtimes: [] }));
    expect(s.map((x) => x.title)).toEqual(["Create", "Go to"]);
  });
});
