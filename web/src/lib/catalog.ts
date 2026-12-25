// Pure logic for the runtime cards: many versions side by side, a default per kind, version lists.
import type { CatalogEntry, CatalogSource, Runtime, RuntimeKind } from "./types";

export const KIND_LABEL: Record<string, string> = {
  nginx: "nginx",
  mariadb: "MariaDB",
  mysql: "MySQL",
  postgres: "PostgreSQL",
  redis: "Redis",
  mailpit: "Mailpit",
  vscode: "VS Code",
  vscodium: "VSCodium",
  notepadpp: "Notepad++",
  heidisql: "HeidiSQL",
  dbeaver: "DBeaver",
  php: "PHP",
  java: "Java",
  node: "Node.js",
  go: "Go",
  python: "Python",
  rust: "Rust",
  viteplus: "Vite+",
  cloudflared: "cloudflared",
  bruno: "Bruno",
  hoppscotch: "Hoppscotch",
  composer: "Composer",
  caddy: "Caddy",
  other: "Other",
};
export const kindLabel = (k: string): string => KIND_LABEL[k] ?? k;

/** A category of the Runtimes page. Web servers serve sites; they are not what services run on. */
export interface RuntimeGroup {
  id: "languages" | "tools" | "servers" | "databases" | "mail" | "editors" | "dbtools" | "apiclients";
  title: string;
  text: string;
  kinds: RuntimeKind[];
}

/** Runtime cards by category, in display order. */
export const RUNTIME_GROUPS: RuntimeGroup[] = [
  {
    id: "languages",
    title: "Languages",
    text: "What your services run on.",
    kinds: ["node", "php", "go", "java", "python", "rust"],
  },
  {
    id: "tools",
    title: "Tools",
    text: "Programs your languages use, run with the version a service uses.",
    kinds: ["composer", "viteplus", "cloudflared"],
  },
  {
    id: "servers",
    title: "Web servers",
    text: "Serve your sites at addresses like shop.localhost. One of them serves at a time.",
    kinds: ["caddy", "nginx"],
  },
  {
    id: "databases",
    title: "Databases",
    text: "Run as services on this PC only, with their data in the Zero2Dev folder.",
    kinds: ["mariadb", "mysql", "postgres", "redis"],
  },
  {
    id: "mail",
    title: "Mail",
    text: "Catch the e-mails your apps send and read them in the browser. Nothing leaves this PC.",
    kinds: ["mailpit"],
  },
  {
    id: "editors",
    title: "Code editors",
    text: "Open a project folder from its service page. Settings and extensions are kept in the data folder, not in bin.",
    kinds: ["vscode", "vscodium", "notepadpp"],
  },
  {
    id: "dbtools",
    title: "Database tools",
    text: "Open a database service with the connection filled in.",
    kinds: ["heidisql", "dbeaver"],
  },
  {
    id: "apiclients",
    title: "API clients",
    text: "Try the API a service offers. Their settings are kept in the data folder, not in bin.",
    kinds: ["bruno", "hoppscotch"],
  },
];

/** Groups whose kinds can be services (editors and database tools are opened, not run as services). */
export const SERVICE_GROUP_IDS: RuntimeGroup["id"][] = ["languages", "servers", "databases", "mail"];

/** Whether services run on it: a language, a web server, a database or the mail catcher. */
export function isServiceKind(kind: string): boolean {
  return RUNTIME_GROUPS.some((g) => SERVICE_GROUP_IDS.includes(g.id) && g.kinds.includes(kind as RuntimeKind));
}

/** Desktop programs that are opened (launched), not supervised. */
export function isLaunchable(kind: string): boolean {
  return RUNTIME_GROUPS.some(
    (g) => (g.id === "editors" || g.id === "dbtools" || g.id === "apiclients") && g.kinds.includes(kind as RuntimeKind),
  );
}

/** Database server kinds. */
export function isDatabase(kind: string): boolean {
  return RUNTIME_GROUPS.some((g) => g.id === "databases" && g.kinds.includes(kind as RuntimeKind));
}

/** Kinds that get a card (and a version list), in display order. */
export const CARD_KINDS: RuntimeKind[] = RUNTIME_GROUPS.flatMap((g) => g.kinds);

/** Compares dotted versions numerically ("8.10.1" > "8.9.9"); non-numeric parts compare as text. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split(/[.+_-]/);
  const pb = b.split(/[.+_-]/);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i] ?? "0";
    const y = pb[i] ?? "0";
    const nx = /^\d+$/.test(x);
    const ny = /^\d+$/.test(y);
    if (nx && ny) {
      const d = Number(x) - Number(y);
      if (d !== 0) return d;
    } else if (x !== y) {
      return x < y ? -1 : 1;
    }
  }
  return 0;
}

/** Newest first. */
export function sortNewestFirst(entries: CatalogEntry[]): CatalogEntry[] {
  return [...entries].sort((a, b) => compareVersions(b.version, a.version));
}

export function entriesForKind(catalog: CatalogEntry[], kind: RuntimeKind): CatalogEntry[] {
  return catalog.filter((c) => c.kind === kind);
}

/** Catalog entries for this machine (`supported`), newest first. */
export function supportedForKind(catalog: CatalogEntry[], kind: RuntimeKind): CatalogEntry[] {
  return sortNewestFirst(entriesForKind(catalog, kind).filter((c) => c.supported));
}

/** Every runtime of a kind (installed by Zero2Dev and registered by path). Newest version first, default pinned on top. */
export function runtimesOfKind(runtimes: Runtime[], kind: RuntimeKind): Runtime[] {
  return runtimes
    .filter((r) => r.kind === kind)
    .sort((a, b) => Number(!!b.default) - Number(!!a.default) || compareVersions(b.version || "0", a.version || "0"));
}

export function defaultRuntime(runtimes: Runtime[], kind: RuntimeKind): Runtime | undefined {
  const list = runtimes.filter((r) => r.kind === kind);
  return list.find((r) => r.default) ?? undefined;
}

/** Make default is offered for a non-default runtime when the kind has more than one. */
export function canMakeDefault(r: Runtime, all: Runtime[]): boolean {
  return !r.default && all.filter((x) => x.kind === r.kind).length > 1;
}

export function sourceLabel(r: Runtime): string {
  return r.source === "installed" ? "installed" : "registered by path";
}

/** A catalog entry counts as installed when the daemon says so or a runtime came from it. */
export function isEntryInstalled(entry: CatalogEntry, runtimes: Runtime[]): boolean {
  return entry.installed || runtimes.some((r) => !!r.catalogId && r.catalogId === entry.id);
}

/** Tags shown after the version in the picker: latest, channel, installed, unverified or MD5. */
export function entryTags(c: CatalogEntry, runtimes: Runtime[]): string[] {
  const tags: string[] = [];
  if (c.latest) tags.push("latest");
  if (c.channel === "lts") tags.push("LTS");
  else if (c.channel) tags.push(c.channel);
  if (isEntryInstalled(c, runtimes)) tags.push("installed");
  if (c.unverified) tags.push("unverified");
  else if (c.checksum?.type === "md5") tags.push("MD5");
  return tags;
}

export function optionLabel(c: CatalogEntry, runtimes: Runtime[]): string {
  const tags = entryTags(c, runtimes);
  return tags.length ? `${c.version} (${tags.join(", ")})` : c.version;
}

export interface OptionGroup {
  /** "" when entries have no line. */
  label: string;
  entries: CatalogEntry[];
}

/** Grouped by version line, newest line first; entries inside are newest first. */
export function optionGroups(entries: CatalogEntry[], kind: RuntimeKind): OptionGroup[] {
  const lines = new Map<string, CatalogEntry[]>();
  for (const e of sortNewestFirst(entries)) lines.set(e.line, [...(lines.get(e.line) ?? []), e]);
  return [...lines.entries()]
    .sort((a, b) => compareVersions(b[0] || "0", a[0] || "0"))
    .map(([line, list]) => ({ label: line ? `${kindLabel(kind)} ${line}` : "", entries: list }));
}

/** Whether a newer version of `b`'s line is an update of `a`. The lines of a language are versions to choose between
 *  (PHP 8.3 or 8.4); Caddy has one road, so its next minor version is its update. */
export const sameLine = (a: CatalogEntry, b: CatalogEntry): boolean =>
  a.kind === b.kind && (a.line === b.line || a.kind === "caddy");

/** The update of an installed version: the newest of its line, when this machine can run it and it is not installed
 *  yet. Only for runtimes that came from the catalog. */
export function updateFor(r: Runtime, catalog: CatalogEntry[], runtimes: Runtime[]): CatalogEntry | undefined {
  const cur = r.catalogId ? catalog.find((c) => c.id === r.catalogId) : undefined;
  if (!cur) return undefined;
  const next = sortNewestFirst(catalog.filter((c) => c.supported && c.latest && sameLine(c, cur)))[0];
  return next && next.id !== cur.id && !isEntryInstalled(next, runtimes) ? next : undefined;
}

/** Every update to offer, de-duplicated, newest first. Nothing is ever removed automatically. */
export function updatesAvailable(catalog: CatalogEntry[], runtimes: Runtime[]): CatalogEntry[] {
  const found = new Map<string, CatalogEntry>();
  for (const r of runtimes) {
    const next = updateFor(r, catalog, runtimes);
    if (next) found.set(next.id, next);
  }
  return sortNewestFirst([...found.values()]);
}

/**
 * The version to start with: the newest one, as the program picks it for a new project (nginx's mainline only when
 * there is nothing else). Where the newest is a stop on the way to the next long-term version (Node.js and Java),
 * it is the newest LTS.
 */
export function recommendedEntry(entries: CatalogEntry[]): CatalogEntry | undefined {
  const sorted = sortNewestFirst(entries);
  const steady = sorted.filter((e) => e.channel !== "mainline");
  const newest = steady[0] ?? sorted[0];
  return newest?.channel === "" ? (steady.find((e) => e.channel === "lts") ?? newest) : newest;
}

/** Before the user picks: the version to start with or, once there is one, the newest that is not installed yet.
 *  A valid choice is kept. */
export function defaultSelection(entries: CatalogEntry[], runtimes: Runtime[], previous?: string): string {
  if (previous && entries.some((e) => e.id === previous)) return previous;
  const sorted = sortNewestFirst(entries);
  const free = sorted.filter((e) => !isEntryInstalled(e, runtimes));
  const first = runtimes.some((r) => r.kind === entries[0]?.kind) ? free[0] : recommendedEntry(free);
  return (first ?? sorted[0])?.id ?? "";
}

export type Availability = "check" | "unsupported" | "ok";
/** "check": no entries yet, run Check for versions. "unsupported": entries exist but none for this machine. */
export function availability(catalog: CatalogEntry[], kind: RuntimeKind): Availability {
  const all = entriesForKind(catalog, kind);
  if (all.length === 0) return "check";
  return all.some((c) => c.supported) ? "ok" : "unsupported";
}

export function runtimeTitle(r: Runtime): string {
  return `${kindLabel(r.kind)} ${r.version}`.trim();
}

/** Label in the service form's Runtime select: "PHP 7.1.33", with "(default)" on the default. */
export function runtimeOptionLabel(r: Runtime): string {
  return r.default ? `${runtimeTitle(r)} (default)` : runtimeTitle(r);
}

/** The empty option in the service form: names the current default, or says PATH is used. */
export function defaultOptionLabel(runtimes: Runtime[], kind: RuntimeKind): string {
  const d = defaultRuntime(runtimes, kind);
  return d ? `Default (${runtimeTitle(d)})` : "Default (from PATH)";
}

export const UNVERIFIED_MESSAGE =
  "The publisher does not publish a checksum for this download. It will be downloaded over HTTPS from the publisher's site and its SHA-256 recorded in the installer log, but it cannot be verified. Install anyway?";

export function noDownloadText(os: string, arch: string): string {
  return `No download for ${os}/${arch}. Use Detect on this PC or Register by path.`;
}
export const CHECK_TEXT = "Check for versions to list what is available.";

/** One short line per failing source, e.g. "Java: could not reach api.adoptium.net". */
export function sourceErrors(sources: CatalogSource[]): string[] {
  return sources
    .filter((s) => !s.ok || s.error)
    .map((s) => `${kindLabel(s.kind)}: ${s.error || `could not reach ${s.name}`}`);
}

export function addedMessage(added: string[] | undefined): string {
  const n = added?.length ?? 0;
  return n === 0 ? "Already up to date" : n === 1 ? "1 new version found" : `${n} new versions found`;
}

/** Small label next to a service's kind, e.g. "PHP 7.1.33"; empty when the service uses the default or the runtime is unknown. */
export function serviceRuntimeLabel(runtimeId: string | undefined, runtimes: Runtime[]): string {
  if (!runtimeId) return "";
  const r = runtimes.find((x) => x.id === runtimeId);
  return r ? runtimeTitle(r) : "";
}

/** One line on what each runtime is, for the Runtimes page. */
export const KIND_SUMMARY: Record<string, string> = {
  node: "JavaScript runtime, with npm",
  php: "PHP and its built-in web server",
  go: "The Go compiler and tools",
  java: "Eclipse Temurin JDK",
  python: "Python, with pip and virtual environments",
  rust: "Rust and Cargo, installed with rustup",
  viteplus: "The Vite+ command line with its own Node and pnpm, about 270 MB",
  cloudflared: "Cloudflare's tunnel program, for Share on the Sites page",
  bruno: "API client whose collections are plain files in your project",
  hoppscotch: "Light API client",
  composer: "PHP's package manager. It runs with the PHP of the service that uses it",
  caddy: "Web server with automatic local HTTPS",
  nginx: "Fast web server and reverse proxy",
  mariadb: "MySQL-compatible database server",
  mysql: "Oracle's MySQL database server",
  postgres: "PostgreSQL database server",
  redis: "In-memory store for caches and queues",
  mailpit: "Catches your apps' e-mails, with a web inbox",
  vscode: "Microsoft's code editor",
  vscodium: "VS Code without Microsoft's telemetry",
  notepadpp: "Lightweight text editor",
  heidisql: "Client for MariaDB, MySQL and PostgreSQL",
  dbeaver: "Client for almost any database",
  other: "Programs you registered by path",
};

/** A line of advice in the part of a row that folds out, for what its summary cannot say. */
export const KIND_NOTE: Record<string, string> = {
  rust: "The GNU toolchain needs no administrator install. A crate that needs a C compiler needs MinGW.",
  composer: "Composer is a PHP program: install a PHP too.",
  bruno: "Collections are plain files in your project folder, so they go into Git.",
  hoppscotch: "Collections stay in the app or an account, not in your project. Needs WebView2 (built into Windows 11).",
  cloudflared:
    "One portable program (about 55 MB). Used only when you press Share on a site: a free quick tunnel, no Cloudflare account, ends by itself after the hours you choose.",
  viteplus:
    "Install sets Vite+ up in data\\vite-plus: it downloads its own Node and pnpm, about 270 MB, so the first install takes a few minutes. Your PATH and any Vite+ you already have are not touched. Used by services set to Node from: Vite+.",
};

/** Kinds the search of the Runtimes page finds: by name, by what they are, or by their group. */
export function searchKinds(kinds: RuntimeKind[], query: string): RuntimeKind[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return kinds;
  return kinds.filter((k) => {
    const group = RUNTIME_GROUPS.find((g) => g.kinds.includes(k));
    const text = `${kindLabel(k)} ${k} ${KIND_SUMMARY[k] ?? ""} ${group?.title ?? ""}`.toLowerCase();
    return words.every((w) => text.includes(w));
  });
}

/** The Runtimes page filters: everything, what is installed, or one group. */
export type RuntimeFilter = "all" | "installed" | RuntimeGroup["id"];

/** Kinds to show for a filter, in page order (kinds with nothing installed drop out of "installed"). */
export function filterKinds(filter: RuntimeFilter, runtimes: Runtime[]): RuntimeKind[] {
  if (filter === "all") return CARD_KINDS;
  if (filter === "installed") return CARD_KINDS.filter((k) => runtimes.some((r) => r.kind === k));
  return RUNTIME_GROUPS.find((g) => g.id === filter)?.kinds ?? [];
}
