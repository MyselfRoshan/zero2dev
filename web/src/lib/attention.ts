// "Needs attention" on the dashboard: what broke or cannot work, and the one thing that fixes it.
// Nothing here is news about things that are merely stopped: a stopped service is not a problem.
import { isSiteServerService, lacksHostsLine, serverLabel, siteServer } from "./sites";
import type { HostsStatus, Runtime, Service, ServiceCrashedEvent, ServiceState, Settings, Site } from "./types";
import { isActive } from "./ux";

export interface AttentionItem {
  id: string;
  /** "bad": something broke. "warn": something cannot work yet. */
  level: "bad" | "warn";
  title: string;
  text: string;
  /** The service it is about, for See logs and Dismiss. */
  serviceId?: string;
  /** Comes from a crash notice (service.crashed), not from the service's state. */
  crash?: boolean;
  /** The fix: start this service ... */
  start?: { serviceId: string; label: string };
  /** ... or go here. */
  link?: { href: string; label: string };
}

/** What happened to a crashed service and what Zero2Dev does about it. */
export function crashHeadline(c: ServiceCrashedEvent, state?: ServiceState): string {
  if (c.gaveUp) return `${c.name} gave up after ${c.attempt} ${c.attempt === 1 ? "attempt" : "attempts"}`;
  if (c.limit <= 0) return `${c.name} stopped unexpectedly`;
  // The restart has happened since: do not keep promising one.
  if (state === "starting" || state === "running")
    return `${c.name} stopped unexpectedly and was restarted (attempt ${c.attempt} of ${c.limit})`;
  return `${c.name} stopped unexpectedly, restarting in ${c.retryInSec} s (attempt ${c.attempt} of ${c.limit})`;
}

const sitesCannotOpen = (n: number) => (n === 1 ? "Your site can't be opened" : `Your ${n} sites can't be opened`);

export function attention(
  d: { services: Service[]; sites: Site[]; runtimes: Runtime[]; hosts?: HostsStatus | null },
  settings: Pick<Settings, "siteServer"> | null | undefined,
  crashes: Record<string, ServiceCrashedEvent>,
  dismissed: Record<string, boolean> = {},
): AttentionItem[] {
  const out: AttentionItem[] = [];
  const server = siteServer(settings);
  const sitesOn = d.sites.filter((s) => s.enabled).length;
  const serverSvc = d.services.find((s) => isSiteServerService(s, server));

  for (const c of Object.values(crashes)) {
    const s = d.services.find((x) => x.id === c.id);
    out.push({
      id: `crash:${c.id}`,
      level: "bad",
      title: crashHeadline(c, s?.state),
      text: c.error,
      serviceId: c.id,
      crash: true,
      // A restart that is on its way needs no button.
      ...(s && s.state === "failed" && (c.limit <= 0 || c.gaveUp)
        ? { start: { serviceId: s.id, label: "Start again" } }
        : {}),
    });
  }

  for (const s of d.services) {
    if (s.state !== "failed" || crashes[s.id] || dismissed[s.id]) continue;
    const alsoSites = s === serverSvc && sitesOn ? ` ${sitesCannotOpen(sitesOn)} until it runs.` : "";
    out.push({
      id: `failed:${s.id}`,
      level: "bad",
      title: `${s.name} failed`,
      text: `${s.lastError || "It stopped by itself."}${alsoSites}`,
      serviceId: s.id,
      start: { serviceId: s.id, label: "Start again" },
    });
  }

  if (sitesOn) {
    const name = serverLabel(server);
    const them = sitesOn === 1 ? "it" : "them";
    if (!d.runtimes.some((r) => r.kind === server))
      out.push({
        id: "sites:not-installed",
        level: "warn",
        title: sitesCannotOpen(sitesOn),
        text: `${name} serves ${them} and is not installed yet.`,
        link: { href: `#/runtimes?find=${name}`, label: `Install ${name}` },
      });
    // With everything at rest a stopped site server is normal; with apps running it is in the way.
    else if (serverSvc && serverSvc.state === "stopped" && d.services.some((s) => s !== serverSvc && isActive(s)))
      out.push({
        id: "sites:stopped",
        level: "warn",
        title: sitesCannotOpen(sitesOn),
        text: `${serverSvc.name} serves ${them} and is stopped.`,
        start: { serviceId: serverSvc.id, label: `Start ${serverSvc.name}` },
      });
  }

  // Domains outside .localhost need a line in the Windows hosts file, which is off until the user turns it on.
  const noLine = d.sites.filter((s) => lacksHostsLine(s, d.hosts));
  if (noLine.length)
    out.push({
      id: "sites:hosts",
      level: "warn",
      title:
        noLine.length === 1 ? `${noLine[0].domain} can't be opened` : `${noLine.length} site addresses can't be opened`,
      text: d.hosts?.enabled
        ? d.hosts.problem || "The line for it is missing in the Windows hosts file."
        : `${noLine.length === 1 ? "It needs a line" : "They need lines"} in the Windows hosts file.`,
      link: {
        href: "#/sites?hosts",
        label: d.hosts?.enabled ? "See why" : noLine.length === 1 ? "Add the line" : "Add the lines",
      },
    });
  return out;
}
