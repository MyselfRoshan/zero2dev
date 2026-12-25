// Small helpers for the "Share" feature of the Sites page (docs/API.md, "Amendment: 0.0.7", sharing), and for
// sites on the user's own domain through their Cloudflare tunnel.
import type { Site, Tunnel, TunnelConnector } from "./types";

/** Hours a site can be shared for, the first one is the default (the daemon's DefaultHours is 4). */
export const SHARE_HOURS = [1, 4, 8] as const;
export const DEFAULT_SHARE_HOURS = 4;

/** "3 h 12 min", "45 min", "less than a minute", "ended": the time left until endsAt (an ISO time). */
export function remainingText(endsAt: string, now: number): string {
  const ms = Date.parse(endsAt) - now;
  if (!Number.isFinite(ms) || ms <= 0) return "ended";
  const min = Math.floor(ms / 60000);
  if (min < 1) return "less than a minute";
  const h = Math.floor(min / 60);
  const m = min % 60;
  if (h === 0) return `${m} min`;
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}

/** The clock time the sharing ends, in the user's own format ("14:30"). */
export function endsAtText(endsAt: string): string {
  const d = new Date(endsAt);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

/**
 * What the row of a shared site shows. cloudflared prints the address a moment before this PC can look it up (its
 * own banner says "it may take some time to be reachable"), so a running tunnel is "waiting" until the daemon says
 * `ready`, and "slow" when it has tried for a while and tells why it cannot (`problem`).
 */
export type TunnelPhase = "starting" | "waiting" | "slow" | "ready" | "failed";
export function tunnelPhase(t: Pick<Tunnel, "state" | "ready" | "problem">): TunnelPhase {
  if (t.state === "failed") return "failed";
  if (t.state === "starting") return "starting";
  if (t.ready) return "ready";
  return t.problem ? "slow" : "waiting";
}

/** The words for hours in the dialog: "1 hour", "4 hours". */
export const hoursLabel = (h: number): string => `${h} ${h === 1 ? "hour" : "hours"}`;

/** The connector's state as a word and a dot (the badge classes of app.css). */
export function connectorBadge(state: TunnelConnector["state"]): { word: string; dot: string } {
  switch (state) {
    case "connected":
      return { word: "Connected", dot: "running" };
    case "connecting":
      return { word: "Connecting", dot: "starting" };
    case "failed":
      return { word: "Failed", dot: "failed" };
    default:
      return { word: "Off", dot: "stopped" };
  }
}

/** While it runs, or is trying to, the one button stops it. */
export const connectorRuns = (state: TunnelConnector["state"]): boolean =>
  state === "connected" || state === "connecting";

export const publicUrl = (hostname: string): string => `https://${hostname}`;

/** Why the address on the user's domain cannot be opened now; "" when it can. */
export function publicBlocker(s: Pick<Site, "enabled">, c: Pick<TunnelConnector, "state"> | null): string {
  if (!s.enabled) return "site stopped";
  return c?.state === "connected" ? "" : "domain not connected";
}

/** The service URL without "http://", for a Cloudflare form that asks for the type in a box of its own. */
export const hostAndPort = (service: string): string => service.replace(/^[a-z]+:\/\//i, "").replace(/\/$/, "");

/**
 * The name a subdomain and a domain make; no subdomain means the domain itself. A whole address pasted into the
 * subdomain field is taken as it is, not doubled.
 */
export function joinHostname(sub: string, zone: string): string {
  const s = sub
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/[./]+$/, "");
  if (!s || s === zone) return zone;
  return s.endsWith(`.${zone}`) ? s : `${s}.${zone}`;
}

/** The two parts of a name, by the longest domain it lies in; null when it lies in none of them. */
export function splitHostname(name: string, zones: string[]): { sub: string; zone: string } | null {
  const [zone] = zones.filter((z) => name === z || name.endsWith(`.${z}`)).sort((a, b) => b.length - a.length);
  return zone ? { sub: name.slice(0, -zone.length).replace(/\.$/, ""), zone } : null;
}

/** What to start the subdomain with: "shop" for shop.localhost, so the domain itself is not taken by accident. */
export const suggestedSubdomain = (domain: string): string => domain.split(".")[0];
