import { describe, expect, it } from "vite-plus/test";
import type { HostsStatus } from "./types";
import {
  defaultEnding,
  endingChoices,
  endingNotes,
  isSiteServerService,
  joinDomain,
  lacksHostsLine,
  needsHosts,
  nginxCaPath,
  portStyle,
  serverLabel,
  siteAction,
  siteHealth,
  siteNeeds,
  siteServer,
  siteUrl,
  splitDomain,
  typedAddress,
} from "./sites";

describe("domain endings", () => {
  it("has .localhost as the ending for new sites when none is set", () => {
    expect(defaultEnding(undefined)).toBe("localhost");
    expect(defaultEnding(" .Test ")).toBe("test");
  });
  it("splits a domain at the longest known ending, else at the first dot", () => {
    expect(splitDomain("api.shop.localhost", ["localhost"])).toEqual({ host: "api.shop", ending: "localhost" });
    expect(splitDomain("shop.example.com", ["localhost"])).toEqual({ host: "shop", ending: "example.com" });
    expect(splitDomain("a.b.corp.lan", ["lan", "corp.lan"])).toEqual({ host: "a.b", ending: "corp.lan" });
    expect(splitDomain("shop", ["localhost"])).toEqual({ host: "shop", ending: "" });
    expect(joinDomain("shop", "test")).toBe("shop.test");
    expect(joinDomain("", "test")).toBe("");
  });
  it("takes a whole address in the name box as it is", () => {
    const known = ["localhost", "test"];
    expect(typedAddress("shop", "test", known)).toEqual({ host: "shop", ending: "test", domain: "shop.test" });
    expect(typedAddress("shop.localhost", "localhost", known).domain).toBe("shop.localhost");
    expect(typedAddress(" http://shop.test:8080/ ", "localhost", known)).toEqual({
      host: "shop",
      ending: "test",
      domain: "shop.test",
    });
    expect(typedAddress("api.shop", "localhost", known).domain).toBe("api.shop.localhost");
    expect(typedAddress("", "test", known).domain).toBe("");
  });
  it("offers localhost, test, the default and the endings in use, once each", () => {
    expect(endingChoices("localhost", [])).toEqual(["localhost", "test"]);
    expect(endingChoices("lan", ["a.localhost", "b.dev", "c.d.test"])).toEqual(["localhost", "test", "lan", "dev"]);
  });
  it("says what an ending needs", () => {
    expect(needsHosts("shop.localhost")).toBe(false);
    expect(needsHosts("shop.test")).toBe(true);
    const text = (d: string, https = false, on = true) =>
      endingNotes(d, https, on)
        .map((n) => n.text)
        .join(" ");
    expect(text("shop.localhost")).toMatch(/no setup/);
    expect(text("shop.test", false, false)).toMatch(/hosts file, which is off/);
    expect(text("shop.test")).not.toMatch(/real website/);
    expect(text("shop.local")).toMatch(/slow/);
    expect(text("shop.dev")).toMatch(/HTTPS on/);
    expect(text("shop.dev", true)).not.toMatch(/HTTPS on/);
    expect(text("shop.com")).toMatch(/real website/);
  });
});

describe("addresses and ports", () => {
  it("leaves the usual port out", () => {
    expect(siteUrl("shop.test", false, 80, 443)).toBe("http://shop.test");
    expect(siteUrl("shop.test", true, 80, 443)).toBe("https://shop.test");
    expect(siteUrl("shop.test", true, 8080, 8443)).toBe("https://shop.test:8443");
  });
  it("names the port style", () => {
    expect(portStyle(80, 443)).toBe("standard");
    expect(portStyle("8080", "8443")).toBe("default");
    expect(portStyle(80, 8443)).toBe("custom");
  });
});

describe("site server", () => {
  it("defaults to caddy", () => {
    expect(siteServer(undefined)).toBe("caddy");
    expect(siteServer({} as never)).toBe("caddy");
    expect(siteServer({ siteServer: "nginx" })).toBe("nginx");
    expect(serverLabel("caddy")).toBe("Caddy");
  });
  it("recognises the managed services", () => {
    expect(isSiteServerService({ kind: "caddy", args: [] }, "caddy")).toBe(true);
    expect(
      isSiteServerService({ kind: "nginx", args: ["-p", "{home}/nginx/", "-c", "{home}/config/nginx.conf"] }, "nginx"),
    ).toBe(true);
    // a user's own nginx service with its own config is not the sites server
    expect(isSiteServerService({ kind: "nginx", args: [] }, "nginx")).toBe(false);
    expect(isSiteServerService({ kind: "caddy", args: [] }, "nginx")).toBe(false);
  });
  it("builds the CA path with the home separator", () => {
    expect(nginxCaPath("D:\\z\\data")).toBe("D:\\z\\data\\nginx\\certs\\ca.crt");
    expect(nginxCaPath("/z/data/")).toBe("/z/data/nginx/certs/ca.crt");
  });
});

describe("whether a site can be opened", () => {
  const caddy = { id: "c", name: "Caddy", kind: "caddy", args: [], state: "running" } as const;
  const app = { id: "a", name: "Shop web", kind: "node", args: [], state: "running" } as const;
  const site = {
    enabled: true,
    type: "proxy",
    serviceId: "a",
    upstreamPort: 0,
    domain: "shop.localhost" as string,
  } as const;
  const health = (s: object, services: object[], installed = true, hosts?: HostsStatus | null) =>
    siteHealth({ ...site, ...s }, services as never, "caddy", installed, hosts);
  const file = (o: Partial<HostsStatus>) =>
    ({ supported: true, enabled: false, wanted: ["shop.test"], entries: [], own: [], ...o }) as HostsStatus;

  it("needs the switch, the server and the service", () => {
    expect(health({}, [caddy, app])).toEqual({ state: "live", text: "Reachable" });
    expect(health({ enabled: false }, [caddy, app]).state).toBe("off");
    expect(health({}, [app], false)).toEqual({ state: "down", text: "Caddy is not installed" });
    expect(health({}, [{ ...caddy, state: "stopped" }, app])).toEqual({
      state: "down",
      text: "Caddy is stopped",
      startId: "c",
    });
    expect(health({}, [caddy, { ...app, state: "failed" }])).toEqual({
      state: "down",
      text: "Shop web failed",
      startId: "a",
    });
  });
  it("has one button: Start while it is off or waits for something, else Stop", () => {
    const act = (s: object, services: object[]) => siteAction({ ...site, ...s }, services as never, "caddy");
    expect(act({}, [caddy, app])).toBe("stop");
    expect(act({ enabled: false }, [caddy, app])).toBe("start");
    expect(act({}, [{ ...caddy, state: "stopped" }, app])).toBe("start");
    expect(act({}, [caddy, { ...app, state: "failed" }])).toBe("start");
    // on its way, gone or not installed: there is nothing Start could add
    expect(act({}, [caddy, { ...app, state: "starting" }])).toBe("stop");
    expect(act({}, [app])).toBe("stop");
    // a folder waits for the web server only
    expect(act({ type: "static" }, [caddy, { ...app, state: "stopped" }])).toBe("stop");
  });
  it("starts the web server before the site's own service", () => {
    const both = [
      { ...app, state: "stopped" },
      { ...caddy, state: "failed" },
    ];
    expect(siteNeeds(site, both as never, "caddy").map((x) => x.name)).toEqual(["Caddy", "Shop web"]);
  });
  it("offers no start for something on its way, or gone", () => {
    expect(health({}, [caddy, { ...app, state: "starting" }])).toEqual({ state: "down", text: "Shop web is starting" });
    expect(health({}, [caddy])).toEqual({ state: "down", text: "Its service was deleted" });
  });
  it("a folder needs only the server; a plain port promises nothing", () => {
    expect(health({ type: "static", serviceId: "" }, [caddy]).text).toBe("Reachable");
    expect(health({ serviceId: "", upstreamPort: 4000 }, [caddy]).text).toBe("Forwards to port 4000");
  });
  it("a domain outside .localhost needs its line in the hosts file", () => {
    const test = { domain: "shop.test" };
    expect(health(test, [caddy, app], true, file({}))).toEqual({ state: "down", text: "Not in the hosts file" });
    expect(health(test, [caddy, app], true, file({ enabled: true, entries: ["shop.test"] })).state).toBe("live");
    // .localhost never needs one
    expect(health({}, [caddy, app], true, file({})).state).toBe("live");
    // what stops the site itself is said first
    expect(health(test, [caddy, { ...app, state: "stopped" }], true, file({})).text).toBe("Shop web is stopped");
    // nothing is claimed about a file that is not known, or that is not ours to change
    expect(health(test, [caddy, app], true, null).state).toBe("live");
    expect(health(test, [caddy, app], true, file({ supported: false })).state).toBe("live");
  });
  it("says which sites lack their line, also while something else is in the way", () => {
    const shop = { enabled: true, domain: "shop.test" };
    expect(lacksHostsLine(shop, file({}))).toBe(true);
    expect(lacksHostsLine(shop, file({ enabled: true }))).toBe(true); // wanted, and not written: something went wrong
    expect(lacksHostsLine(shop, file({ enabled: true, entries: ["shop.test"] }))).toBe(false);
    expect(lacksHostsLine({ enabled: true, domain: "shop.localhost" }, file({}))).toBe(false);
    expect(lacksHostsLine({ enabled: false, domain: "shop.test" }, file({}))).toBe(false);
    expect(lacksHostsLine(shop, null)).toBe(false);
    // a line the user keeps themselves (another tool, or by hand) does the same
    expect(lacksHostsLine(shop, file({ own: ["shop.test"] }))).toBe(false);
    // a new site while it is turned on: its line is on its way
    expect(lacksHostsLine({ enabled: true, domain: "new.test" }, file({ enabled: true }))).toBe(false);
  });
});
