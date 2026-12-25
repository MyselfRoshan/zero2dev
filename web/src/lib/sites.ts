import { joinPath } from "./installer";
import type { HostsStatus, Service, Settings, Site, SiteServer } from "./types";

// ---- addresses: the ending of a domain (.localhost, .test, ...) and the ports ----

/** The ending new sites get (Settings.domainSuffix), "localhost" when it is not set. */
export function defaultEnding(suffix: string | null | undefined): string {
  return (suffix ?? "").trim().replace(/^\./, "").toLowerCase() || "localhost";
}

export const joinDomain = (host: string, ending: string): string => (host && ending ? `${host}.${ending}` : host);

/**
 * A domain as the name part and the ending: the longest known ending that fits, else everything after the first
 * dot. "api.shop.localhost" is "api.shop" + "localhost"; "shop.example.com" is "shop" + "example.com".
 */
export function splitDomain(domain: string, endings: string[]): { host: string; ending: string } {
  const known = endings.filter((e) => e && domain.endsWith("." + e)).sort((a, b) => b.length - a.length)[0];
  if (known) return { host: domain.slice(0, -known.length - 1), ending: known };
  const dot = domain.indexOf(".");
  if (dot < 0) return { host: domain, ending: "" };
  return { host: domain.slice(0, dot), ending: domain.slice(dot + 1) };
}

/**
 * What the name box and the ending list mean together. A whole address in the name box ("http://shop.test/")
 * counts as it is when it ends in a known ending, so it reads right while it is still being typed.
 */
export function typedAddress(
  text: string,
  ending: string,
  endings: string[],
): { host: string; ending: string; domain: string } {
  const typed = text
    .trim()
    .replace(/^https?:\/\//, "")
    .replace(/[:/].*$/, "");
  const whole = endings.some((e) => e && typed.endsWith("." + e));
  const parts = whole ? splitDomain(typed, endings) : { host: typed, ending };
  return { ...parts, domain: joinDomain(parts.host, parts.ending) };
}

/** The endings to offer: the two usual ones, the default, and those the sites already use. */
export function endingChoices(def: string, domains: string[]): string[] {
  const base = ["localhost", "test", def];
  const used = domains.map((d) => splitDomain(d, base).ending);
  return [...new Set([...base, ...used])].filter(Boolean);
}

export interface EndingNote {
  tone: "ok" | "info" | "warn";
  text: string;
  /** The note about the hosts file being off: the form adds where to turn it on. */
  offerHosts?: boolean;
}

/** Endings reserved for use on one's own computer or network: no real website can have them. */
const PRIVATE_ENDINGS = ["localhost", "test", "example", "invalid", "local", "internal", "lan", "home.arpa"];
/** Real endings that browsers only open over HTTPS (HSTS preload). */
const HTTPS_ONLY = ["dev", "app", "page"];

const endsIn = (domain: string, ending: string): boolean => domain.endsWith("." + ending);

/** Whether the domain only opens with a line in the Windows hosts file (all but *.localhost). */
export const needsHosts = (domain: string): boolean => !!domain && !/(^|\.)localhost$/.test(domain);

/** What to say under the address field, most important last. */
export function endingNotes(domain: string, https: boolean, hostsOn: boolean): EndingNote[] {
  if (!needsHosts(domain)) return [{ tone: "ok", text: "Works in the browser with no setup." }];
  const notes: EndingNote[] = [
    hostsOn
      ? { tone: "info", text: "Zero2Dev adds it to the Windows hosts file." }
      : { tone: "warn", text: "Needs a line in the Windows hosts file, which is off.", offerHosts: true },
  ];
  if (endsIn(domain, "local"))
    notes.push({
      tone: "warn",
      text: "Windows asks the network for .local names first, so it can be slow. .test is a better choice.",
    });
  const last = domain.slice(domain.lastIndexOf(".") + 1);
  if (HTTPS_ONLY.includes(last) && !https)
    notes.push({ tone: "warn", text: `Browsers only open .${last} over HTTPS: switch HTTPS on.` });
  if (!PRIVATE_ENDINGS.some((e) => endsIn(domain, e)))
    notes.push({ tone: "warn", text: `If ${domain} is a real website, this PC will open your site instead of it.` });
  return notes;
}

/** The address a site opens at, without the port when it is the usual one. */
export function siteUrl(domain: string, https: boolean, httpPort: number, httpsPort: number): string {
  const port = https ? httpsPort : httpPort;
  const usual = https ? 443 : 80;
  return `${https ? "https" : "http"}://${domain}${port === usual ? "" : ":" + port}`;
}

export type PortStyle = "standard" | "default" | "custom";
export function portStyle(http: string | number, https: string | number): PortStyle {
  const pair = `${http}/${https}`;
  return pair === "80/443" ? "standard" : pair === "8080/8443" ? "default" : "custom";
}

/** The program that serves the sites; settings from older daemons have no field, which means Caddy. */
export function siteServer(s: Pick<Settings, "siteServer"> | null | undefined): SiteServer {
  return s?.siteServer === "nginx" ? "nginx" : "caddy";
}

export const serverLabel = (s: SiteServer): string => (s === "nginx" ? "nginx" : "Caddy");

/** The managed nginx service for sites is recognised by its generated config argument. */
export const NGINX_CONF_ARG = "{home}/config/nginx.conf";

/** Whether svc is the service that serves the sites for the given server. */
export function isSiteServerService(svc: Pick<Service, "kind" | "args">, server: SiteServer): boolean {
  if (server === "nginx") return svc.kind === "nginx" && (svc.args ?? []).includes(NGINX_CONF_ARG);
  return svc.kind === "caddy";
}

/** Root certificate to trust for HTTPS sites served by nginx (generated by Zero2Dev). */
export function nginxCaPath(homeDir: string): string {
  return joinPath(homeDir, "nginx", "certs", "ca.crt");
}

type HostsLines = Pick<HostsStatus, "supported" | "enabled" | "wanted" | "entries" | "own">;

/** Whether a switched-on site cannot be opened because its domain has no line in the Windows hosts file.
 *  Where the file is not known, or not ours to change (not Windows), nothing is claimed. */
export function lacksHostsLine(site: Pick<Site, "enabled" | "domain">, hosts: HostsLines | null | undefined): boolean {
  if (!site.enabled || !needsHosts(site.domain) || !hosts?.supported) return false;
  if (hosts.entries.includes(site.domain) || hosts.own.includes(site.domain)) return false;
  // Turned on, the line of a new site is being written: hosts.changed follows, and until then nothing is claimed.
  return !hosts.enabled || hosts.wanted.includes(site.domain);
}

/** What the status says when only the line is missing. */
export const NO_HOSTS_LINE = "Not in the hosts file";

export interface SiteHealth {
  /** "live": it can be opened. "off": switched off. "down": switched on, but something is in the way. */
  state: "live" | "off" | "down";
  /** In words, for the list: "Reachable", "Shop web is stopped". */
  text: string;
  /** The service to start so that it can be opened. */
  startId?: string;
}

type NeededSite = Pick<Site, "enabled" | "type" | "serviceId">;
type NeededService = Pick<Service, "id" | "name" | "kind" | "args" | "state">;

/** The services a site waits for that Start would start: its web server, then its own service, when they
 *  are stopped or failed. One that is starting or stopping is left alone. */
export function siteNeeds<S extends NeededService>(site: NeededSite, services: S[], server: SiteServer): S[] {
  const web = services.find((x) => isSiteServerService(x, server));
  const app = site.type !== "static" && site.serviceId ? services.find((x) => x.id === site.serviceId) : undefined;
  return [web, app].filter((x): x is S => !!x && (x.state === "stopped" || x.state === "failed"));
}

/** What the one button of a site does: "start" while it is off or something it needs is not running. */
export function siteAction(site: NeededSite, services: NeededService[], server: SiteServer): "start" | "stop" {
  return !site.enabled || siteNeeds(site, services, server).length > 0 ? "start" : "stop";
}

/** Whether a site can be opened right now. Being switched on is not enough: its server and its service must run,
 *  and a domain outside .localhost needs its line in the hosts file. */
export function siteHealth(
  site: Pick<Site, "enabled" | "type" | "serviceId" | "upstreamPort" | "domain">,
  services: Pick<Service, "id" | "name" | "kind" | "args" | "state">[],
  server: SiteServer,
  serverInstalled: boolean,
  hosts?: HostsLines | null,
): SiteHealth {
  if (!site.enabled) return { state: "off", text: "Stopped" };
  const name = serverLabel(server);
  const web = services.find((x) => isSiteServerService(x, server));
  const why = (x: { id: string; name: string; state: Service["state"] }): SiteHealth =>
    x.state === "starting" || x.state === "stopping"
      ? { state: "down", text: `${x.name} is ${x.state}` }
      : { state: "down", text: x.state === "failed" ? `${x.name} failed` : `${x.name} is stopped`, startId: x.id };
  if (!web) return { state: "down", text: serverInstalled ? `${name} is being set up` : `${name} is not installed` };
  if (web.state !== "running") return why(web);
  if (site.type !== "static" && site.serviceId) {
    const app = services.find((x) => x.id === site.serviceId);
    if (!app) return { state: "down", text: "Its service was deleted" };
    if (app.state !== "running") return why(app);
  }
  if (lacksHostsLine(site, hosts)) return { state: "down", text: NO_HOSTS_LINE };
  // Nothing tells whether another program answers on a plain port, so do not promise it.
  if (site.type !== "static" && !site.serviceId)
    return { state: "live", text: `Forwards to port ${site.upstreamPort}` };
  return { state: "live", text: "Reachable" };
}
