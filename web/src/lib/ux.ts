// Pure helpers behind the simplified UI: the getting-started checklist, friendly service
// kinds, the readable command line and the "points to" choice of the site form.
import { isDatabase, KIND_SUMMARY, kindLabel } from "./catalog";
import type { Runtime, Service, Site, SiteType, SitesBulkResult, StartAllResult, StopAllResult } from "./types";

// ---- getting started ----

export interface SetupStep {
  id: "runtime" | "service" | "site";
  title: string;
  text: string;
  done: boolean;
  href: string;
  action: string;
  optional?: boolean;
}

/** The three steps a new user goes through, in order. `next` is the first one not done. */
export function setupSteps(counts: { runtimes: number; services: number; sites: number }): {
  steps: SetupStep[];
  next: SetupStep | undefined;
  complete: boolean;
} {
  const steps: SetupStep[] = [
    {
      id: "runtime",
      title: "Install a runtime",
      text: "Node.js, PHP, Go, Java, Caddy or nginx. Or let Zero2Dev find the ones already on this PC.",
      done: counts.runtimes > 0,
      href: "#/runtimes",
      action: "Open runtimes",
    },
    {
      id: "service",
      title: "Add your app as a service",
      text: "Point Zero2Dev at your project folder. It starts the app, checks its port and keeps the logs.",
      done: counts.services > 0,
      href: "#/services/new",
      action: "Add a service",
    },
    {
      id: "site",
      title: "Give it a local domain",
      text: "Open your app at an address like shop.localhost instead of a port number.",
      done: counts.sites > 0,
      href: "#/sites?new",
      action: "Add a site",
      optional: true,
    },
  ];
  const next = steps.find((s) => !s.done);
  return { steps, next, complete: !next };
}

// ---- services ----

/** Label of a service kind in the form and lists: "Node.js", "Custom command". */
export function serviceKindLabel(k: string): string {
  return k === "custom" ? "Custom command" : kindLabel(k);
}

/** Running or on its way: what Stop acts on. */
export const isActive = (s: Pick<Service, "state">): boolean => s.state === "running" || s.state === "starting";

/** The browser address of a service; databases have none (they are not web servers). */
export function serviceUrl(s: Pick<Service, "kind" | "port">): string | null {
  return s.port > 0 && !isDatabase(s.kind) ? `http://127.0.0.1:${s.port}` : null;
}

/**
 * What a service is, in one line: "PHP in C:\\work\\shop". One without a folder of yours (a database, the site
 * server) says what it does instead.
 */
export function serviceAbout(s: Pick<Service, "kind" | "cwd">, ownFolder: boolean): string {
  if (ownFolder && s.cwd) return `${serviceKindLabel(s.kind)} in ${s.cwd}`;
  return KIND_SUMMARY[s.kind] ?? serviceKindLabel(s.kind);
}

export type ServiceFilter = "all" | "running" | "stopped" | "failed";

/** Whether a service is in a filter of the Services page; one on its way up counts as running. */
export function inFilter(s: Pick<Service, "state">, f: ServiceFilter): boolean {
  if (f === "all") return true;
  if (f === "running") return isActive(s);
  if (f === "failed") return s.state === "failed";
  return s.state === "stopped" || s.state === "stopping";
}

/** Whether a service matches the search of the Services page: name, type, port or folder. */
export function matchesService(s: Pick<Service, "name" | "kind" | "port" | "cwd">, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return [s.name, serviceKindLabel(s.kind), s.port > 0 ? String(s.port) : "", s.cwd].some((x) =>
    x.toLowerCase().includes(q),
  );
}

/** The runtime a service would use: its own pick, else the default (or first) of its kind. */
export function serviceRuntime(s: Pick<Service, "kind" | "runtimeId">, runtimes: Runtime[]): Runtime | undefined {
  if (s.runtimeId) return runtimes.find((r) => r.id === s.runtimeId);
  const ofKind = runtimes.filter((r) => r.kind === s.kind);
  return ofKind.find((r) => r.default) ?? ofKind[0];
}

// ---- sites ----

/** What a site points at, in the words of the form. */
export type SiteTarget = "service" | "port" | "folder";

export function siteTargetOf(s: Pick<Site, "type" | "serviceId">): SiteTarget {
  if (s.type === "static") return "folder";
  return s.serviceId ? "service" : "port";
}

export const SITE_TARGET_LABEL: Record<SiteTarget, string> = {
  service: "A service",
  port: "A port",
  folder: "A folder",
};

/** The API type for a target. A PHP service keeps the dedicated php type. */
export function siteTypeFor(target: SiteTarget, serviceKind?: string): SiteType {
  if (target === "folder") return "static";
  return target === "service" && serviceKind === "php" ? "php" : "proxy";
}

/** Domain suggested from a site name: "My Shop!" -> "my-shop.localhost". Empty when nothing usable is left. */
export function suggestDomain(name: string, suffix: string): string {
  const label = name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 63)
    .replace(/-+$/, "");
  return label ? `${label}.${suffix}` : "";
}

// ---- editors and database tools ----

const EDITOR_KINDS = ["vscode", "vscodium", "notepadpp"];
const DBTOOL_KINDS = ["heidisql", "dbeaver"];

/** One runtime per kind (its default, else the first), in a fixed kind order. */
function onePerKind(runtimes: Runtime[], kinds: string[]): Runtime[] {
  const out: Runtime[] = [];
  for (const k of kinds) {
    const of = runtimes.filter((r) => r.kind === k);
    const pick = of.find((r) => r.default) ?? of[0];
    if (pick) out.push(pick);
  }
  return out;
}

/** Installed code editors to offer "Open in" for a project folder. */
export function editorsFor(runtimes: Runtime[]): Runtime[] {
  return onePerKind(runtimes, EDITOR_KINDS);
}

/** Installed database tools that can open a service of this kind (none for Redis). */
export function dbToolsFor(runtimes: Runtime[], serviceKind: string): Runtime[] {
  if (!isDatabase(serviceKind) || serviceKind === "redis") return [];
  return onePerKind(runtimes, DBTOOL_KINDS);
}

// ---- databases ----

/** How to connect to a database service (the Connection section of its page). */
export interface ConnectionInfo {
  host: string;
  port: number;
  /** The administrator: root, postgres, or "" for Redis. */
  user: string;
  /** The administrator password, "" when there is none. */
  password: string;
  /** The URL to connect with, the password included (URL-escaped) when there is one. */
  url: string;
  /** The same URL with the password shown as ********, for the screen. */
  maskedUrl: string;
  /** The line under the details: what the password (or its absence) means. */
  hint: string;
}

/** How to connect to a database service Zero2Dev set up (local only; with the password when one is set). */
export function connectionInfo(s: Pick<Service, "kind" | "port"> & { adminPassword?: string }): ConnectionInfo | null {
  if (!isDatabase(s.kind) || s.port <= 0) return null;
  const host = "127.0.0.1";
  const password = s.adminPassword ?? "";
  const user = s.kind === "mariadb" || s.kind === "mysql" ? "root" : s.kind === "postgres" ? "postgres" : "";
  const make = (pw: string) => {
    const auth = pw ? `${user}:${pw}@` : user ? `${user}@` : "";
    switch (s.kind) {
      case "mariadb":
      case "mysql":
        return `mysql://${auth}${host}:${s.port}`;
      case "postgres":
        return `postgresql://${auth}${host}:${s.port}/postgres`;
      default:
        return `redis://${auth}${host}:${s.port}`;
    }
  };
  const local = "the server only accepts connections from this PC (127.0.0.1).";
  let hint: string;
  if (!password) hint = `No password: ${local}`;
  else if (s.kind === "postgres")
    hint = `Password set: apps get it in DB_PASSWORD and DATABASE_URL. PostgreSQL still lets programs on this PC connect without it; the password is for apps and tools that ask for one. As before, ${local}`;
  else if (s.kind === "redis")
    hint = `Password set: Redis asks for it, and apps get it in DB_PASSWORD and REDIS_URL. As before, ${local}`;
  else
    hint = `Password set: apps get it in DB_PASSWORD and DATABASE_URL, and HeidiSQL and DBeaver use it. As before, ${local}`;
  return {
    host,
    port: s.port,
    user,
    password,
    url: make(password ? encodeURIComponent(password) : ""),
    maskedUrl: make(password ? "********" : ""),
    hint,
  };
}

/** The delete confirmation text; database services keep their data folder. */
export function deleteServiceMessage(s: Pick<Service, "kind" | "id">, running: boolean, dataDir: string): string {
  const what = running
    ? "This service is running. Zero2Dev will stop it, then delete it and its log file."
    : "This deletes the service and its log file.";
  if (isDatabase(s.kind))
    return `${what} The database files are kept in ${dataDir}; delete that folder yourself if you no longer need them.`;
  return `${what} This cannot be undone.`;
}

// ---- stop all ----

/** What to tell the user after "Stop all": a toast kind and its sentence. */
export function stopAllMessage(r: StopAllResult): { kind: "info" | "success" | "error"; text: string } {
  const n = r.stopped.length;
  if (r.failed.length > 0) {
    const names = r.failed.slice(0, 3).map((f) => f.name);
    if (r.failed.length > 3) names.push(`${r.failed.length - 3} more`);
    return { kind: "error", text: `${n} stopped. Could not stop: ${names.join(", ")}. ${r.failed[0].error}` };
  }
  if (n === 0) return { kind: "info", text: "No services were running." };
  return { kind: "success", text: n === 1 ? "Stopped 1 service." : `Stopped ${n} services.` };
}

// ---- start all, enable all ----

/** What to tell the user after "Start all": a toast kind and its sentence. */
export function startAllMessage(r: StartAllResult): { kind: "info" | "success" | "error"; text: string } {
  const n = r.started.length;
  if (r.failed.length > 0) {
    const names = r.failed.slice(0, 3).map((f) => f.name);
    if (r.failed.length > 3) names.push(`${r.failed.length - 3} more`);
    return { kind: "error", text: `${n} started. Could not start: ${names.join(", ")}. ${r.failed[0].error}` };
  }
  if (n === 0) return { kind: "info", text: "Every service is already running." };
  return { kind: "success", text: n === 1 ? "Started 1 service." : `Started ${n} services.` };
}

/** What to tell the user after "Start all" / "Stop all" on the sites. */
export function sitesBulkMessage(r: SitesBulkResult, on: boolean): { kind: "info" | "success"; text: string } {
  if (r.changed === 0) return { kind: "info", text: `All sites are already ${on ? "started" : "stopped"}.` };
  const what = r.changed === 1 ? "1 site" : `${r.changed} sites`;
  return { kind: "success", text: `${on ? "Started" : "Stopped"} ${what}.` };
}
