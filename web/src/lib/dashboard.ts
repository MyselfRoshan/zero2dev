// Pure helpers behind the dashboard: the overview numbers, the one-line status and the
// recent activity across services.
import { isDatabase, updatesAvailable } from "./catalog";
import { fmtCpu, fmtMem } from "./format";
import { startSequence } from "./projects";
import { isSiteServerService, serverLabel, siteServer } from "./sites";
import type { CatalogEntry, LogLine, Project, Runtime, Service, Settings, Site } from "./types";

export interface Overview {
  services: { total: number; running: number; failed: number; states: Service["state"][] };
  sites: { total: number; enabled: number; server: string; serverRunning: boolean; serverInstalled: boolean };
  runtimes: { kinds: number; versions: number; updates: number };
  databases: { total: number; running: number };
}

const up = (s: Service) => s.state === "running";

export function overview(
  d: { services: Service[]; sites: Site[]; runtimes: Runtime[]; catalog: CatalogEntry[] },
  settings: Pick<Settings, "siteServer"> | null | undefined,
): Overview {
  const server = siteServer(settings);
  const serverSvc = d.services.filter((s) => isSiteServerService(s, server));
  const apps = d.services;
  const dbs = apps.filter((s) => isDatabase(s.kind));
  return {
    services: {
      total: apps.length,
      running: apps.filter(up).length,
      failed: apps.filter((s) => s.state === "failed").length,
      states: apps.map((s) => s.state),
    },
    sites: {
      total: d.sites.length,
      enabled: d.sites.filter((s) => s.enabled).length,
      server: serverLabel(server),
      serverRunning: serverSvc.some(up),
      serverInstalled: d.runtimes.some((r) => r.kind === server),
    },
    runtimes: {
      kinds: new Set(d.runtimes.map((r) => r.kind)).size,
      versions: d.runtimes.length,
      updates: updatesAvailable(d.catalog, d.runtimes).length,
    },
    databases: { total: dbs.length, running: dbs.filter(up).length },
  };
}

/** "2 of 3 services running, 1 failed": the first line of the dashboard. */
export function statusSentence(o: Overview): string {
  if (o.services.total === 0) return "No services yet";
  const running = `${o.services.running} of ${o.services.total} service${o.services.total === 1 ? "" : "s"} running`;
  return o.services.failed ? `${running}, ${o.services.failed} failed` : running;
}

/** What the running services use together: "31 % CPU, 1.4 GB", or "" while nothing runs or is measured. */
export function usageSentence(services: Pick<Service, "state" | "cpu" | "memBytes">[]): string {
  const on = services.filter((s) => s.state === "running" && s.memBytes > 0);
  if (!on.length) return "";
  const sum = (f: (s: (typeof on)[number]) => number) => on.reduce((n, s) => n + (f(s) || 0), 0);
  return `${fmtCpu(sum((s) => s.cpu))} CPU, ${fmtMem(sum((s) => s.memBytes))}`;
}

export interface ServiceGroups {
  /** Every project with its services, in the order Start brings them up. */
  projects: { project: Project; services: Service[] }[];
  /** Services that are in no project. */
  rest: Service[];
}

/** The services by project. One that several projects share is listed in each of them. */
export function groupServices(projects: Project[], services: Service[]): ServiceGroups {
  const byId = new Map(services.map((s) => [s.id, s]));
  const used = new Set(projects.flatMap((p) => p.serviceIds));
  return {
    projects: projects.map((project) => ({
      project,
      services: startSequence(project.serviceIds, services).map((id) => byId.get(id)!),
    })),
    rest: services.filter((s) => !used.has(s.id)),
  };
}

export interface Activity extends LogLine {
  serviceId: string;
  serviceName: string;
  seq: number;
}

/**
 * The newest n log lines across all services, newest first. `streams` keeps only some of them: the
 * dashboard leaves the ordinary output out, or a busy web server would push everything else away.
 */
export function recentActivity(
  byService: Record<string, (LogLine & { seq: number })[]>,
  services: Pick<Service, "id" | "name">[],
  n = 8,
  streams?: LogLine["stream"][],
): Activity[] {
  const names = new Map(services.map((s) => [s.id, s.name]));
  const all: Activity[] = [];
  for (const [id, lines] of Object.entries(byService)) {
    const name = names.get(id);
    if (!name) continue;
    const kept = streams ? lines.filter((l) => streams.includes(l.stream)) : lines;
    for (const l of kept.slice(-n)) all.push({ ...l, serviceId: id, serviceName: name });
  }
  all.sort((a, b) => (a.ts === b.ts ? b.seq - a.seq : a.ts < b.ts ? 1 : -1));
  return all.slice(0, n);
}

/** The latest output line of a service, for its dashboard card. */
export function lastLine(lines: LogLine[] | undefined): LogLine | undefined {
  if (!lines) return undefined;
  for (let i = lines.length - 1; i >= 0; i--) if (lines[i].text.trim()) return lines[i];
  return undefined;
}
