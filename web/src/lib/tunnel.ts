// Small helpers for the "Share" feature of the Sites page (docs/API.md, "Amendment: 0.0.7", sharing).
import type { Tunnel } from "./types";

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
