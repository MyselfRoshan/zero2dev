import { describe, expect, it } from "vite-plus/test";
import { attention, crashHeadline } from "./attention";
import type { HostsStatus, Runtime, Service, ServiceCrashedEvent, Site } from "./types";

const svc = (o: Partial<Service>): Service =>
  ({ kind: "node", args: [], state: "stopped", lastError: "", ...o }) as Service;
const crash = (o: Partial<ServiceCrashedEvent>): ServiceCrashedEvent => ({
  id: "w",
  name: "Worker",
  error: "exit status 1",
  attempt: 1,
  limit: 0,
  retryInSec: 0,
  gaveUp: false,
  ...o,
});
const site = (o: Partial<Site> = {}): Site => ({ id: "s", enabled: true, domain: "shop.localhost", ...o }) as Site;
const caddy = svc({ id: "c", name: "Caddy", kind: "caddy" });
const caddyRuntime = [{ kind: "caddy" }] as Runtime[];
const ids = (x: ReturnType<typeof attention>) => x.map((i) => i.id);

describe("needs attention", () => {
  it("is silent when things are merely stopped", () => {
    const d = { services: [svc({ id: "a", name: "A" }), caddy], sites: [site()], runtimes: caddyRuntime };
    expect(attention(d, null, {})).toEqual([]);
  });
  it("lists a failed service with its reason and a way to start it again", () => {
    const d = {
      services: [svc({ id: "a", name: "API", state: "failed", lastError: "port 3000 is in use" })],
      sites: [],
      runtimes: [],
    };
    const [it1] = attention(d, null, {});
    expect(it1).toMatchObject({ id: "failed:a", level: "bad", title: "API failed", text: "port 3000 is in use" });
    expect(it1.start).toEqual({ serviceId: "a", label: "Start again" });
    // put away: gone until it fails again
    expect(attention(d, null, {}, { a: true })).toEqual([]);
  });
  it("shows a crash once, not as a failed service too", () => {
    const d = { services: [svc({ id: "w", name: "Worker", state: "failed" })], sites: [], runtimes: [] };
    const items = attention(d, null, { w: crash({}) });
    expect(ids(items)).toEqual(["crash:w"]);
    expect(items[0]).toMatchObject({ crash: true, start: { serviceId: "w" } });
  });
  it("offers no button while a restart is on its way", () => {
    const d = { services: [svc({ id: "w", name: "Worker", state: "failed" })], sites: [], runtimes: [] };
    expect(attention(d, null, { w: crash({ limit: 5, retryInSec: 4 }) })[0].start).toBeUndefined();
    expect(attention(d, null, { w: crash({ limit: 5, attempt: 5, gaveUp: true }) })[0].start).toBeDefined();
  });
  it("says when sites cannot open: no server installed, or a stopped one while apps run", () => {
    const running = svc({ id: "a", name: "A", state: "running" });
    expect(attention({ services: [], sites: [site()], runtimes: [] }, null, {})[0]).toMatchObject({
      title: "Your site can't be opened",
      text: "Caddy serves it and is not installed yet.",
      link: { href: "#/runtimes?find=Caddy", label: "Install Caddy" },
    });
    const d = { services: [running, caddy], sites: [site(), site({ id: "t" })], runtimes: caddyRuntime };
    expect(attention(d, null, {})[0]).toMatchObject({
      title: "Your 2 sites can't be opened",
      text: "Caddy serves them and is stopped.",
      start: { serviceId: "c", label: "Start Caddy" },
    });
    // sites that are switched off need no server
    expect(attention({ ...d, sites: [site({ enabled: false })] }, null, {})).toEqual([]);
    // the chosen server counts, not any
    expect(attention(d, { siteServer: "nginx" }, {})[0].link?.label).toBe("Install nginx");
  });
  it("says when a domain has no line in the hosts file, and where to turn that on", () => {
    const hosts = (o: Partial<HostsStatus> = {}) =>
      ({ supported: true, enabled: false, wanted: ["shop.test"], entries: [], own: [], ...o }) as HostsStatus;
    const d = { services: [], sites: [site({ domain: "shop.test" }), site({ id: "t" })], runtimes: caddyRuntime };
    expect(attention({ ...d, hosts: hosts() }, null, {})).toEqual([
      {
        id: "sites:hosts",
        level: "warn",
        title: "shop.test can't be opened",
        text: "It needs a line in the Windows hosts file.",
        link: { href: "#/sites?hosts", label: "Add the line" },
      },
    ]);
    // turned on, but Windows did not let it write: the reason counts
    const broken = hosts({ enabled: true, problem: "The hosts file cannot be written." });
    expect(attention({ ...d, hosts: broken }, null, {})[0]).toMatchObject({
      text: "The hosts file cannot be written.",
      link: { label: "See why" },
    });
    // the line is there (ours or the user's own), the file is not known, or it is not Windows
    expect(attention({ ...d, hosts: hosts({ own: ["shop.test"] }) }, null, {})).toEqual([]);
    expect(attention({ ...d, hosts: hosts({ enabled: true, entries: ["shop.test"] }) }, null, {})).toEqual([]);
    expect(attention({ ...d, hosts: null }, null, {})).toEqual([]);
    expect(attention({ ...d, hosts: hosts({ supported: false }) }, null, {})).toEqual([]);
  });
  it("puts a failed site server in one line with what it takes down", () => {
    const d = { services: [{ ...caddy, state: "failed" as const }], sites: [site()], runtimes: caddyRuntime };
    const items = attention(d, null, {});
    expect(items).toHaveLength(1);
    expect(items[0].text).toContain("Your site can't be opened until it runs.");
  });
});

describe("crash headline", () => {
  it("does not promise a restart that has happened", () => {
    expect(crashHeadline(crash({}))).toBe("Worker stopped unexpectedly");
    expect(crashHeadline(crash({ limit: 5, attempt: 2, retryInSec: 2 }), "failed")).toBe(
      "Worker stopped unexpectedly, restarting in 2 s (attempt 2 of 5)",
    );
    expect(crashHeadline(crash({ limit: 5, attempt: 2 }), "running")).toBe(
      "Worker stopped unexpectedly and was restarted (attempt 2 of 5)",
    );
    expect(crashHeadline(crash({ limit: 5, attempt: 5, gaveUp: true }))).toBe("Worker gave up after 5 attempts");
  });
});
