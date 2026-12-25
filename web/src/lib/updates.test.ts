import { describe, expect, it } from "vite-plus/test";
import type { CatalogEntry, Runtime, RuntimeKind, Service } from "./types";
import {
  keepKey,
  loadUpdateNotes,
  nextStep,
  removeWarning,
  rowOffer,
  saveUpdateNotes,
  stepText,
  usedBy,
  type UpdateNotes,
} from "./updates";

const entry = (kind: RuntimeKind, version: string, line: string, o: Partial<CatalogEntry> = {}): CatalogEntry =>
  ({
    id: `${kind}-${version}`,
    kind,
    version,
    line,
    name: `${kind} ${version}`,
    channel: "stable",
    latest: false,
    supported: true,
    installed: false,
    unverified: false,
    ...o,
  }) as CatalogEntry;
const catalog: CatalogEntry[] = [
  entry("node", "27.1.0", "27", { channel: "", latest: true }),
  entry("node", "26.14.0", "26", { channel: "lts", latest: true }),
  entry("node", "26.13.1", "26", { channel: "lts" }),
  entry("php", "8.4.1", "8.4", { latest: true }),
  entry("php", "8.3.13", "8.3", { latest: true }),
  entry("php", "8.3.12", "8.3"),
  entry("nginx", "1.27.2", "1.27", { channel: "mainline", latest: true, unverified: true }),
  entry("nginx", "1.26.2", "1.26", { latest: true, unverified: true }),
  entry("vscode", "1.145.1", "", { latest: true }),
  entry("vscode", "1.145.0", ""),
  entry("caddy", "2.9.1", "2.9", { latest: true }),
  entry("caddy", "2.8.4", "2.8", { latest: true }),
];
const rt = (kind: RuntimeKind, version: string, o: Partial<Runtime> = {}): Runtime =>
  ({
    id: `rt-${version}`,
    kind,
    version,
    name: `${kind} ${version}`,
    source: "installed",
    catalogId: `${kind}-${version}`,
    installedAt: "2026-12-01T10:00:00Z",
    binary: "",
    ...o,
  }) as Runtime;
const svc = (name: string, o: Partial<Service> = {}): Service =>
  ({ id: name, name, kind: "node", runtimeId: "", state: "stopped", startedAt: null, ...o }) as Service;
const none: UpdateNotes = { kept: [], switched: {} };
const old = rt("node", "26.13.1", { default: true });
const fresh = rt("node", "26.14.0", { installedAt: "2026-12-20T10:00:00Z" });

describe("what a row offers", () => {
  it("nothing installed: the version to start with", () => {
    expect(rowOffer("php", catalog, []).install?.version).toBe("8.4.1");
    // the newest Node.js is a stop on the way to the next long-term one; nginx's mainline is for the curious
    expect(rowOffer("node", catalog, []).install?.version).toBe("26.14.0");
    expect(rowOffer("nginx", catalog, []).install?.version).toBe("1.26.2");
    // no version list yet
    expect(rowOffer("go", catalog, [])).toEqual({ install: undefined });
  });
  it("installed: only what is new, and nothing to press when it is up to date", () => {
    expect(rowOffer("node", catalog, [old])).toEqual({ update: catalog[1], open: undefined });
    expect(rowOffer("php", catalog, [rt("php", "8.4.1", { default: true })])).toEqual({
      update: undefined,
      open: undefined,
    });
    // another version is offered under Manage, not as an update
    expect(rowOffer("nginx", catalog, [rt("nginx", "1.26.2")]).update).toBeUndefined();
  });
  it("two versions: the update of the default comes first", () => {
    const both = [rt("php", "8.4.1"), rt("php", "8.3.12", { default: true })];
    expect(rowOffer("php", catalog, both).update?.version).toBe("8.3.13");
  });
  it("an editor or a tool: Open, which starts the default", () => {
    const both = [rt("vscode", "1.145.1"), rt("vscode", "1.145.0", { default: true })];
    expect(rowOffer("vscode", catalog, both)).toEqual({ update: undefined, open: both[1] });
    expect(rowOffer("vscode", catalog, [])).toEqual({ install: catalog[8] });
  });
  it("Caddy's next minor version is its update", () => {
    expect(rowOffer("caddy", catalog, [rt("caddy", "2.8.4", { default: true })]).update?.version).toBe("2.9.1");
  });
});

describe("after an update", () => {
  const step = (runtimes: Runtime[], services: Service[] = [], notes = none, kind: RuntimeKind = "node") =>
    nextStep(kind, { catalog, runtimes, services }, notes);

  it("first: use the new version, because the old one is still the default", () => {
    const s = step([old, fresh], [svc("Shop web"), svc("Docs", { runtimeId: old.id })])!;
    expect(s).toMatchObject({ do: "use", from: { version: "26.13.1" }, to: { version: "26.14.0" } });
    expect(stepText(s)).toEqual({
      title: "26.14.0 is installed.",
      text: "Shop web still uses 26.13.1, the default.",
    });
    expect(stepText(step([old, fresh])!).text).toBe("26.13.1 is still the default.");
    expect(
      stepText(
        step(
          [old, fresh],
          ["A", "B", "C"].map((n) => svc(n)),
        )!,
      ).text,
    ).toBe("3 services still use 26.13.1, the default.");
  });

  // the new one is the default now
  const after = [
    { ...old, default: false },
    { ...fresh, default: true },
  ];
  const at = (startedAt: string) => svc("Shop web", { state: "running", startedAt });
  const switched: UpdateNotes = { kept: [], switched: { node: "2026-12-20T12:00:00Z" } };

  it("then: restart what was started before", () => {
    const s = step(after, [at("2026-12-20T11:00:00Z"), svc("Docs")], switched)!;
    expect(s).toMatchObject({ do: "restart", services: [{ name: "Shop web" }] });
    expect(stepText(s).text).toBe("Shop web runs 26.13.1 until it restarts.");
  });
  it("last: remove the old one, once nothing uses it", () => {
    const s = step(after, [at("2026-12-20T12:30:00Z"), svc("Docs")], switched)!;
    expect(s).toMatchObject({ do: "remove", from: { version: "26.13.1" } });
    expect(stepText(s)).toEqual({ title: "26.13.1 is still here.", text: "Nothing uses it any more." });
    expect(step([after[1]])).toBeNull();
  });
  it("does not know when the default changed: what runs since before the new version is on the old one", () => {
    expect(step(after, [at("2026-12-19T09:00:00Z")])!.do).toBe("restart");
    expect(step(after, [at("2026-12-21T09:00:00Z")])!.do).toBe("remove");
  });
  it("a service that is set to the old version has to be changed itself", () => {
    const s = step(after, [svc("Legacy", { runtimeId: old.id })], switched)!;
    expect(s).toMatchObject({ do: "change", services: [{ name: "Legacy" }] });
    expect(stepText(s).text).toBe("Legacy is set to 26.13.1.");
  });
  it("stays quiet about versions that are kept on purpose", () => {
    expect(step([old, fresh], [], { kept: [keepKey(old, fresh)], switched: {} })).toBeNull();
    // other lines side by side, a program registered by path, one the list does not know
    expect(step([rt("php", "8.4.1", { default: true }), rt("php", "8.3.12")], [], none, "php")).toBeNull();
    expect(step([{ ...old, source: "registered", catalogId: undefined }, fresh])).toBeNull();
    expect(step([{ ...old, catalogId: "node-1" }, fresh])).toBeNull();
  });
  it("does not offer to remove a version while running services may still be on it", () => {
    // PHP's default went from 8.3.12 to 8.4.1, and Blog has run since before that
    const php = [rt("php", "8.4.1", { default: true }), rt("php", "8.3.12"), rt("php", "8.3.13")];
    const blog = svc("Blog", { kind: "php", state: "running", startedAt: "2026-12-20T11:00:00Z" });
    const n: UpdateNotes = { kept: [], switched: { php: "2026-12-20T12:00:00Z" } };
    expect(step(php, [blog], n, "php")).toBeNull();
    expect(step(php, [{ ...blog, state: "stopped" }], n, "php")!.do).toBe("remove");
  });
  it("speaks of Open for an editor", () => {
    const s = step([rt("vscode", "1.145.0", { default: true }), rt("vscode", "1.145.1")], [], none, "vscode")!;
    expect(stepText(s).text).toBe("Open still starts 1.145.0.");
  });
});

describe("who uses a version", () => {
  it("names the services set to it and, for the default, those that follow it", () => {
    const all = [svc("Shop web"), svc("Docs", { runtimeId: fresh.id }), svc("Blog", { kind: "php" })];
    expect(usedBy(old, all)).toBe("Used by Shop web");
    expect(usedBy(fresh, all)).toBe("Used by Docs");
    expect(usedBy(fresh, [])).toBe("Not used by a service");
  });
  it("warns before a version is removed that may be running", () => {
    const warn = (r: Runtime, services: Service[], runtimes = [r], notes = none) =>
      removeWarning(r, { runtimes, services }, notes);
    const up = svc("Shop web", { state: "running", startedAt: "2026-12-20T11:00:00Z" });
    expect(warn(old, [up])).toBe("Shop web is running and may use it. Stop it first.");
    expect(warn(old, [svc("Shop web")])).toBe("");
    // after the default changed: only what was started before
    const was = { ...old, default: false };
    const now = [was, { ...fresh, default: true }];
    expect(warn(was, [up], now, { kept: [], switched: { node: "2026-12-20T12:00:00Z" } })).toMatch(/may use it/);
    expect(warn(was, [up], now, { kept: [], switched: { node: "2026-12-20T10:30:00Z" } })).toBe("");
    // set to another version
    expect(warn(old, [{ ...up, runtimeId: fresh.id }], [old, fresh])).toBe("");
    expect(warn(rt("vscode", "1.145.0"), [])).toBe("Close it first if it is open.");
    // forgetting a registered program deletes nothing
    expect(warn({ ...old, source: "registered" }, [up])).toBe("");
  });
});

describe("what the browser remembers", () => {
  it("keeps the choices, and works without storage", () => {
    const mem = new Map<string, string>();
    const st = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) };
    expect(loadUpdateNotes(st)).toEqual(none);
    saveUpdateNotes({ kept: ["a>b"], switched: { node: "2026-12-20T12:00:00Z" } }, st);
    expect(loadUpdateNotes(st)).toEqual({ kept: ["a>b"], switched: { node: "2026-12-20T12:00:00Z" } });
    for (const bad of ["nonsense", '{"kept":3,"switched":[]}', "null"])
      expect(loadUpdateNotes({ getItem: () => bad })).toEqual(none);
    const blocked = () => {
      throw new Error("blocked");
    };
    expect(loadUpdateNotes({ getItem: blocked })).toEqual(none);
    expect(() => saveUpdateNotes(none, { setItem: blocked })).not.toThrow();
  });
});
