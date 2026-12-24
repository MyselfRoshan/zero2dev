import { describe, expect, it } from "vite-plus/test";
import {
  defaultEnding,
  endingChoices,
  endingNotes,
  isSiteServerService,
  joinDomain,
  needsHosts,
  nginxCaPath,
  portStyle,
  serverLabel,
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
