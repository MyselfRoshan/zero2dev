// The rows of the Runtimes page: what one offers, and what is left to do after an update.
//
// An update installs the new version beside the old one. Nothing is switched or removed by itself, so the row
// says what comes next, one step at a time: use the new version, restart what still runs the old one, remove it.
import {
  compareVersions,
  defaultRuntime,
  isLaunchable,
  recommendedEntry,
  runtimesOfKind,
  sameLine,
  supportedForKind,
  updateFor,
} from "./catalog";
import { joinNames } from "./snapshots";
import type { CatalogEntry, Runtime, RuntimeKind, Service } from "./types";
import { isActive } from "./ux";

/** The one or two things you most likely want from a runtime, ready to press in its row. */
export interface RowOffer {
  /** Nothing of this kind is installed: the version to start with. */
  install?: CatalogEntry;
  /** A newer version of what you have; the default's line comes first. */
  update?: CatalogEntry;
  /** An editor or a tool: what Open starts. */
  open?: Runtime;
}

export function rowOffer(kind: RuntimeKind, catalog: CatalogEntry[], runtimes: Runtime[]): RowOffer {
  const have = runtimesOfKind(runtimes, kind); // the default is on top
  if (!have.length) return { install: recommendedEntry(supportedForKind(catalog, kind)) };
  let update: CatalogEntry | undefined;
  for (const r of have) update ??= updateFor(r, catalog, runtimes);
  return { update, open: isLaunchable(kind) ? have[0] : undefined };
}

/** The services that run on a version: those set to it and, for the default, those that follow it. */
export function usersOf(r: Runtime, services: Service[]): Service[] {
  return services.filter((s) => s.runtimeId === r.id || (!!r.default && s.kind === r.kind && !s.runtimeId));
}

/** "Used by Shop web and Blog", for the list of versions. */
export function usedBy(r: Runtime, services: Service[]): string {
  const users = usersOf(r, services);
  return users.length ? `Used by ${who(users)}` : "Not used by a service";
}

// ---- after an update ----

/** What this browser remembers for the steps after an update. */
export interface UpdateNotes {
  /** Old versions the user keeps, as keepKey(): their rows stop asking. */
  kept: string[];
  /** When the default of a kind was last changed (ISO time): what started before it runs the version before it. */
  switched: Record<string, string>;
}

export interface UpdateStep {
  /** use: the old one is still the default. change: services are set to the old one. restart: running services
   *  still have it. remove: nothing uses it. */
  do: "use" | "change" | "restart" | "remove";
  from: Runtime;
  to: Runtime;
  /** The services it is about. */
  services: Service[];
}

export const keepKey = (from: Runtime, to: Runtime): string => `${from.id}>${to.id}`;

/** Running services that may have a version open: those set to it, those that follow it as the default, and those
 *  started before the default changed. That was not before the default was installed, also when nobody noted it. */
function mayRun(r: Runtime, d: { runtimes: Runtime[]; services: Service[] }, notes: UpdateNotes): Service[] {
  const time = (t?: string) => Date.parse(t ?? "") || 0;
  const since = Math.max(time(notes.switched[r.kind]), time(defaultRuntime(d.runtimes, r.kind)?.installedAt));
  const before = (s: Service) => !!s.startedAt && Date.parse(s.startedAt) < since;
  return d.services.filter(
    (s) => isActive(s) && (s.runtimeId ? s.runtimeId === r.id : s.kind === r.kind && (!!r.default || before(s))),
  );
}

/** What is left to do for a kind where a newer version of the same line is installed beside an older one. */
export function nextStep(
  kind: RuntimeKind,
  d: { catalog: CatalogEntry[]; runtimes: Runtime[]; services: Service[] },
  notes: UpdateNotes,
): UpdateStep | null {
  const mine = runtimesOfKind(d.runtimes, kind).filter((r) => r.source === "installed" && r.catalogId);
  const entryOf = (r: Runtime) => d.catalog.find((c) => c.id === r.catalogId);
  const def = defaultRuntime(d.runtimes, kind);

  for (const from of mine) {
    const old = entryOf(from);
    if (!old) continue;
    const to = mine
      .filter((r) => {
        const e = entryOf(r);
        return !!e && sameLine(e, old);
      })
      .reduce((a, b) => (compareVersions(b.version, a.version) > 0 ? b : a));
    if (to.id === from.id || notes.kept.includes(keepKey(from, to))) continue;
    if (from.default) return { do: "use", from, to, services: usersOf(from, d.services).filter((s) => !s.runtimeId) };
    const set = d.services.filter((s) => s.runtimeId === from.id);
    if (set.length) return { do: "change", from, to, services: set };
    const late = mayRun(from, d, notes);
    if (late.length) {
      // which of the old ones they run is known only when the new default is this one's successor
      if (def?.id === to.id) return { do: "restart", from, to, services: late };
      continue;
    }
    return { do: "remove", from, to, services: [] };
  }
  return null;
}

const who = (services: Service[]) =>
  services.length > 2 ? `${services.length} services` : joinNames(services.map((s) => s.name));

/** The step in words, for the row: what is the case, then why it matters. */
export function stepText({ do: step, from, to, services }: UpdateStep): { title: string; text: string } {
  const one = services.length === 1;
  switch (step) {
    case "use":
      return {
        title: `${to.version} is installed.`,
        text: services.length
          ? `${who(services)} still ${one ? "uses" : "use"} ${from.version}, the default.`
          : isLaunchable(from.kind)
            ? `Open still starts ${from.version}.`
            : `${from.version} is still the default.`,
      };
    case "change":
      return {
        title: `${to.version} is installed.`,
        text: `${who(services)} ${one ? "is" : "are"} set to ${from.version}.`,
      };
    case "restart":
      return {
        title: `${to.version} is the default now.`,
        text: `${who(services)} ${one ? "runs" : "run"} ${from.version} until ${one ? "it restarts" : "they restart"}.`,
      };
    case "remove":
      return { title: `${from.version} is still here.`, text: "Nothing uses it any more." };
  }
}

/** Before a version is removed: what to stop or close first. Its folder is deleted, and Windows does not let go
 *  of a program that runs. */
export function removeWarning(r: Runtime, d: { runtimes: Runtime[]; services: Service[] }, notes: UpdateNotes): string {
  if (r.source !== "installed") return "";
  if (isLaunchable(r.kind)) return "Close it first if it is open.";
  const up = mayRun(r, d, notes);
  if (!up.length) return "";
  return `${who(up)} ${up.length === 1 ? "is running and may use it. Stop it" : "are running and may use it. Stop them"} first.`;
}

// ---- remembered in this browser ----

const KEY = "zero2dev.runtimes.updates";

/** Empty when nothing is stored, or storage is not available. */
export function loadUpdateNotes(storage?: Pick<Storage, "getItem">): UpdateNotes {
  try {
    const v = JSON.parse((storage ?? globalThis.localStorage).getItem(KEY) ?? "{}") as Partial<UpdateNotes>;
    return {
      kept: Array.isArray(v.kept) ? v.kept.filter((k) => typeof k === "string") : [],
      switched: v.switched && typeof v.switched === "object" && !Array.isArray(v.switched) ? v.switched : {},
    };
  } catch {
    return { kept: [], switched: {} };
  }
}

export function saveUpdateNotes(n: UpdateNotes, storage?: Pick<Storage, "setItem">): void {
  try {
    (storage ?? globalThis.localStorage).setItem(
      KEY,
      JSON.stringify({ kept: n.kept.slice(-50), switched: n.switched }),
    );
  } catch {
    /* private mode: remembered for this page only */
  }
}
