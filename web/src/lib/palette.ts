// The search of the top bar (Ctrl+K): every page, project, service, site and runtime, and what can be
// done with each right now. Building and ranking the list is pure; ui/CommandPalette.svelte runs it.
import { CARD_KINDS, isDatabase, kindLabel } from "./catalog";
import { HELP_TOPICS, helpHref } from "./help";
import { NAV_ITEMS } from "./nav";
import { projectStatus, servicesLine } from "./projects";
import { siteAction } from "./sites";
import { TOURS } from "./tours";
import type { Project, Runtime, Service, ServiceState, Site, SiteServer, Tunnel } from "./types";
import { dbToolsFor, editorsFor, isActive, serviceKindLabel, serviceUrl } from "./ux";

/** What Enter does. The dialog maps each one to the same action the pages use. */
export type CommandAction =
  | { type: "go"; href: string }
  | { type: "open"; url: string }
  | { type: "start" | "stop" | "restart" | "terminal"; serviceId: string }
  | { type: "launch"; runtimeId: string; path?: string; serviceId?: string }
  | { type: "projectStart" | "projectStop"; projectId: string }
  | { type: "startAll" | "stopAll" | "quit" }
  | { type: "site"; siteId: string; on: boolean }
  | { type: "unshare"; siteId: string }
  | { type: "theme"; theme: "system" | "light" | "dark" }
  | { type: "tour"; id: string };

export type CommandType = "Project" | "Service" | "Site" | "Create" | "Page" | "Runtime" | "Tutorial" | "Help" | "App";

export interface Command {
  id: string;
  type: CommandType;
  label: string;
  /** A few words after the label, such as the state or the address. */
  hint?: string;
  /** Extra words to find it by; never shown. */
  words?: string;
  icon?: string;
  /** Brand mark of a service or runtime kind, instead of an icon. */
  kind?: string;
  /** State dot of a service. */
  state?: ServiceState;
  /** Breaks ties: the thing itself (0), start and stop (1), then the rest. Unset is last. */
  order?: number;
  run: CommandAction;
}

export interface PaletteData {
  services: Service[];
  projects: Project[];
  sites: Site[];
  runtimes: Runtime[];
  tunnels?: Tunnel[];
  /** The program that serves the sites (Caddy when not said). */
  server?: SiteServer;
}

const CREATE: Omit<Command, "type">[] = [
  {
    id: "new:service",
    label: "New service",
    words: "add app database run create",
    icon: "plus",
    run: { type: "go", href: "#/services/new" },
  },
  {
    id: "new:framework",
    label: "New project from a framework",
    words:
      "create laravel symfony wordpress php express nestjs nextjs next.js vite react vue svelte astro django fastapi flask gin fiber axum spring boot html",
    icon: "rocket",
    run: { type: "go", href: "#/create" },
  },
  {
    id: "new:project",
    label: "New project",
    words: "create group services sites",
    icon: "projects",
    run: { type: "go", href: "#/projects/new" },
  },
  {
    id: "new:import",
    label: "Import a project",
    words: "zero2dev.json clone cloned repository git share",
    icon: "download",
    run: { type: "go", href: "#/projects/import" },
  },
  {
    id: "new:site",
    label: "New site",
    words: "create domain address localhost https",
    icon: "sites",
    run: { type: "go", href: "#/sites?new" },
  },
];

const APP: Omit<Command, "type">[] = [
  { id: "app:startAll", label: "Start all services", words: "everything run", icon: "play", run: { type: "startAll" } },
  { id: "app:stopAll", label: "Stop all services", words: "everything end", icon: "stop", run: { type: "stopAll" } },
  {
    id: "app:light",
    label: "Use the light theme",
    words: "appearance colour color",
    icon: "sun",
    run: { type: "theme", theme: "light" },
  },
  {
    id: "app:dark",
    label: "Use the dark theme",
    words: "appearance colour color",
    icon: "moon",
    run: { type: "theme", theme: "dark" },
  },
  {
    id: "app:system",
    label: "Follow the Windows theme",
    words: "appearance colour color system",
    icon: "monitor",
    run: { type: "theme", theme: "system" },
  },
  { id: "app:quit", label: "Quit Zero2Dev", words: "exit close shut down", icon: "power", run: { type: "quit" } },
];

const enc = encodeURIComponent;

function serviceCommands(s: Service, runtimes: Runtime[]): Command[] {
  const kind = serviceKindLabel(s.kind);
  const url = serviceUrl(s);
  const up = isActive(s);
  const out: Omit<Command, "type">[] = [
    {
      id: `svc:${s.id}`,
      label: s.name,
      hint: [kind === s.name ? "" : kind, s.port > 0 ? `port ${s.port}` : ""].filter(Boolean).join(", "),
      kind: s.kind,
      state: s.state,
      order: 0,
      run: { type: "go", href: `#/services/${enc(s.id)}` },
    },
  ];
  const verb = (type: "start" | "stop" | "restart", label: string) =>
    out.push({
      id: `svc:${s.id}:${type}`,
      label: `${label} ${s.name}`,
      icon: type === "start" ? "play" : type,
      order: type === "restart" ? 2 : 1,
      run: { type, serviceId: s.id },
    });
  if (up) {
    verb("stop", "Stop");
    verb("restart", "Restart");
  } else if (s.state !== "stopping") verb("start", "Start");
  if (url && s.state === "running")
    out.push({
      id: `svc:${s.id}:open`,
      label: `Open ${s.name} in the browser`,
      hint: url.replace("http://", ""),
      icon: "external",
      order: 2,
      run: { type: "open", url },
    });
  out.push(
    {
      id: `svc:${s.id}:logs`,
      label: `Logs of ${s.name}`,
      words: "output errors",
      icon: "logs",
      order: 3,
      run: { type: "go", href: `#/logs?service=${enc(s.id)}` },
    },
    {
      id: `svc:${s.id}:terminal`,
      label: `Open a terminal for ${s.name}`,
      words: "console shell command prompt",
      icon: "terminal",
      run: { type: "terminal", serviceId: s.id },
    },
  );
  if (s.cwd && !isDatabase(s.kind))
    for (const r of editorsFor(runtimes))
      out.push({
        id: `svc:${s.id}:editor:${r.kind}`,
        label: `Open ${s.name} in ${kindLabel(r.kind)}`,
        words: "editor code folder",
        kind: r.kind,
        run: { type: "launch", runtimeId: r.id, path: s.cwd },
      });
  if (s.port > 0)
    for (const r of dbToolsFor(runtimes, s.kind))
      out.push({
        id: `svc:${s.id}:dbtool:${r.kind}`,
        label: `Open ${s.name} in ${kindLabel(r.kind)}`,
        words: "database client",
        kind: r.kind,
        run: { type: "launch", runtimeId: r.id, serviceId: s.id },
      });
  if (!up)
    out.push({
      id: `svc:${s.id}:edit`,
      label: `Edit ${s.name}`,
      words: "settings change",
      icon: "edit",
      run: { type: "go", href: `#/services/${enc(s.id)}/edit` },
    });
  return out.map((c) => ({ ...c, type: "Service" }));
}

function projectCommands(p: Project, services: Service[], sites: Site[]): Command[] {
  const st = projectStatus(p, services, sites);
  const out: Omit<Command, "type">[] = [];
  if (st.canStart)
    out.push({
      id: `prj:${p.id}:start`,
      label: `Start ${p.name}`,
      hint: servicesLine(st),
      icon: "play",
      order: 1,
      run: { type: "projectStart", projectId: p.id },
    });
  if (st.canStop)
    out.push({
      id: `prj:${p.id}:stop`,
      label: `Stop ${p.name}`,
      hint: servicesLine(st),
      icon: "stop",
      order: 1,
      run: { type: "projectStop", projectId: p.id },
    });
  out.push(
    {
      id: `prj:${p.id}`,
      label: p.name,
      hint: servicesLine(st),
      icon: "projects",
      order: 0,
      run: { type: "go", href: `#/projects?show=${enc(p.id)}` },
    },
    {
      id: `prj:${p.id}:snapshots`,
      label: `Snapshots of ${p.name}`,
      words: "restore clone backup",
      icon: "history",
      run: { type: "go", href: `#/projects/${enc(p.id)}/snapshots` },
    },
    {
      id: `prj:${p.id}:edit`,
      label: `Edit ${p.name}`,
      words: "start order services sites",
      icon: "edit",
      run: { type: "go", href: `#/projects/${enc(p.id)}/edit` },
    },
  );
  return out.map((c) => ({ ...c, type: "Project" }));
}

function siteCommands(s: Site, shared: boolean, services: Service[], server: SiteServer): Command[] {
  const out: Command[] = [];
  if (s.enabled)
    out.push({
      id: `site:${s.id}:open`,
      type: "Site",
      label: `Open ${s.domain}`,
      hint: s.name,
      words: "browser",
      icon: "external",
      order: 2,
      run: { type: "open", url: s.url },
    });
  const action = siteAction(s, services, server);
  out.push({
    id: `site:${s.id}:${action}`,
    type: "Site",
    label: `${action === "start" ? "Start" : "Stop"} ${s.domain}`,
    hint: s.name,
    words: "switch turn on off enable disable",
    icon: "sites",
    run: { type: "site", siteId: s.id, on: action === "start" },
  });
  // Sharing puts a site on the internet: the search opens the dialog that says so, it never starts it itself.
  if (shared)
    out.push({
      id: `site:${s.id}:unshare`,
      type: "Site",
      label: `Stop sharing ${s.domain}`,
      hint: s.name,
      words: "public address tunnel cloudflared end",
      icon: "stop",
      order: 1,
      run: { type: "unshare", siteId: s.id },
    });
  else if (s.enabled)
    out.push({
      id: `site:${s.id}:share`,
      type: "Site",
      label: `Share ${s.domain}`,
      hint: s.name,
      words: "public address tunnel cloudflared internet client phone",
      icon: "share",
      run: { type: "go", href: `#/sites?share=${enc(s.id)}` },
    });
  return out;
}

/** Every command that makes sense right now, in the order ties are shown in. */
export function buildCommands(d: PaletteData): Command[] {
  const have = new Set(d.runtimes.map((r) => r.kind));
  return [
    ...d.projects.flatMap((p) => projectCommands(p, d.services, d.sites)),
    ...d.services.flatMap((s) => serviceCommands(s, d.runtimes)),
    ...d.sites.flatMap((s) =>
      siteCommands(
        s,
        (d.tunnels ?? []).some((t) => t.siteId === s.id),
        d.services,
        d.server ?? "caddy",
      ),
    ),
    ...CREATE.map((c): Command => ({ ...c, type: "Create" })),
    ...NAV_ITEMS.map((n): Command => ({
      id: `page:${n.name}`,
      type: "Page",
      label: n.label,
      words: n.words,
      icon: n.icon,
      run: { type: "go", href: n.href },
    })),
    {
      id: "page:addresses",
      type: "Page",
      label: "Address settings",
      words:
        "sites ports 80 443 8080 8443 without port number ending domain suffix test local hosts file https certificate trust caddy nginx site server your own domain cloudflare tunnel token api token dns",
      icon: "settings",
      run: { type: "go", href: "#/sites?addresses" },
    },
    ...CARD_KINDS.map((k): Command => ({
      id: `rt:${k}`,
      type: "Runtime",
      label: `${have.has(k) ? "Manage" : "Install"} ${kindLabel(k)}`,
      // "install node" also finds an installed one: its row is where another version is added
      words: "install runtime another version update default",
      kind: k,
      run: { type: "go", href: `#/runtimes?find=${enc(kindLabel(k))}` },
    })),
    ...APP.map((c): Command => ({ ...c, type: "App" })),
    ...HELP_TOPICS.map((t): Command => ({
      id: `help:${t.id}`,
      type: "Help",
      label: t.title,
      words: `help how ${t.words}`,
      icon: "help",
      run: { type: "go", href: helpHref(t.id) },
    })),
    ...TOURS.map((t): Command => ({
      id: `tour:${t.id}`,
      type: "Tutorial",
      label: `Tutorial: ${t.title}`,
      words: `help show me how learn ${t.summary}`,
      icon: t.icon,
      run: { type: "tour", id: t.id },
    })),
  ];
}

// ---- finding ----

const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "");
const isWordStart = (text: string, i: number) => i === 0 || !/[a-z0-9]/.test(text[i - 1]);

/** How well one search word matches a text; 0 means it does not. */
function wordScore(word: string, text: string): number {
  if (text === word) return 120;
  if (text.startsWith(word)) return 100;
  let inside = false;
  for (let i = text.indexOf(word); i >= 0; i = text.indexOf(word, i + 1)) {
    if (isWordStart(text, i)) return 75;
    inside = true;
  }
  return inside && word.length > 1 ? 40 : 0;
}

/** Letters in order with gaps ("shpapi" finds "Shop API"): the last resort for typing fast. */
function looseScore(word: string, text: string): number {
  if (word.length < 3) return 0;
  let at = -1;
  for (const ch of word) {
    at = text.indexOf(ch, at + 1);
    if (at < 0) return 0;
  }
  return 10;
}

function score(c: Command, words: string[], loose: boolean): number {
  const label = norm(c.label);
  const rest = norm(`${c.hint ?? ""} ${c.words ?? ""}`);
  let sum = 0;
  for (const w of words) {
    const s = Math.max(wordScore(w, label), wordScore(w, rest) * 0.3, loose ? looseScore(w, label) : 0);
    if (s === 0) return 0; // every word has to be found somewhere
    sum += s;
  }
  // "shop api" typed in full is the service itself, before anything done to it; a tutorial about
  // something comes after the thing.
  return (
    (sum / words.length + (label === words.join(" ") ? 60 : 0)) *
    (c.type === "Help" ? 0.25 : c.type === "Tutorial" ? 0.5 : 1)
  );
}

/** The commands that match every word of the query, best first. */
export function searchCommands(all: Command[], query: string, limit = 40): Command[] {
  // ".test" and ".env" are looked for without their dot
  const words = norm(query)
    .split(/\s+/)
    .map((w) => w.replace(/^\.+/, ""))
    .filter(Boolean);
  if (!words.length) return [];
  const rank = (loose: boolean) =>
    all
      .map((c, i) => ({ c, i, s: score(c, words, loose) }))
      .filter((x) => x.s > 0)
      .sort((a, b) => b.s - a.s || (a.c.order ?? 9) - (b.c.order ?? 9) || a.i - b.i);
  const exact = rank(false);
  return (exact.length ? exact : rank(true)).slice(0, limit).map((x) => x.c);
}

export interface CommandSection {
  title: string;
  items: Command[];
}

const STATE_ORDER: ServiceState[] = ["failed", "starting", "stopping", "running", "stopped"];

/** What the empty search offers: start or stop a project, your services (failed ones first), then create and go to. */
export function suggestedSections(all: Command[]): CommandSection[] {
  const pick = (f: (c: Command) => boolean) => all.filter(f);
  const services = pick((c) => c.type === "Service" && !!c.state)
    .sort((a, b) => STATE_ORDER.indexOf(a.state!) - STATE_ORDER.indexOf(b.state!))
    .slice(0, 6);
  return [
    {
      title: "Projects",
      items: pick((c) => c.run.type === "projectStart" || c.run.type === "projectStop").slice(0, 6),
    },
    { title: "Services", items: services },
    { title: "Create", items: pick((c) => c.type === "Create") },
    { title: "Go to", items: pick((c) => c.type === "Page") },
  ].filter((s) => s.items.length > 0);
}

/** The label cut into parts, with the ones the query matched marked. */
export function highlight(label: string, query: string): { text: string; hit: boolean }[] {
  const low = label.toLowerCase();
  const hit = Array.from({ length: label.length }, () => false);
  for (const w of query.toLowerCase().split(/\s+/).filter(Boolean)) {
    let i = low.indexOf(w);
    // prefer the start of a word, as the ranking does
    for (let j = i; j >= 0; j = low.indexOf(w, j + 1)) {
      if (isWordStart(low, j)) {
        i = j;
        break;
      }
    }
    if (i >= 0) hit.fill(true, i, i + w.length);
  }
  const out: { text: string; hit: boolean }[] = [];
  for (let i = 0; i < label.length; i++) {
    const last = out[out.length - 1];
    if (last && last.hit === hit[i]) last.text += label[i];
    else out.push({ text: label[i], hit: hit[i] });
  }
  return out;
}
