import { addedMessage } from "./catalog";
import { ApiError, api, consumeTokenFromHash, getToken, onAuthFailure, setToken } from "./api";
import { EventConnection, type EventType, type StreamState } from "./events";
import type {
  CatalogEntry,
  CatalogStatus,
  HostsStatus,
  HostsStatus,
  InstallOptions,
  Job,
  JobDoneEvent,
  JobProgressEvent,
  LogLine,
  LogLineEvent,
  Project,
  Runtime,
  Service,
  ServiceCrashedEvent,
  ServiceStatusEvent,
  ServiceUsage,
  Settings,
  Site,
  Status,
  Tunnel,
  TunnelConnector,
} from "./types";
import type { KindProfile } from "./kinds";
import { loadUpdateNotes, saveUpdateNotes } from "./updates";
import { loadUpdateNotes, saveUpdateNotes } from "./updates";
import {
  THEME_CACHE_KEY,
  applyTheme,
  logoColors,
  logoColors,
  normalizeAccent,
  normalizeMode,
  resolveScheme,
  themeCache,
  type ThemeMode,
} from "./theme";
import { tabIcon } from "./mark";
import { tabIcon } from "./mark";

export const MAX_LOG_LINES = 2000;

export interface LogEntry extends LogLine {
  seq: number;
  serviceId: string;
}
export interface Toast {
  id: number;
  kind: "info" | "success" | "error";
  text: string;
}

export const app = $state({
  phase: "loading" as "notoken" | "loading" | "ready",
  conn: "online" as "online" | "offline" | "unauthorized",
  stream: "idle" as StreamState,
  status: null as Status | null,
  settings: null as Settings | null,
  /** The Windows hosts file: which sites outside .localhost can be opened. null while it is not known. */
  hosts: null as HostsStatus | null,
  /** The connection to the user's own domain. null while it is not known, or when this daemon has none. */
  connector: null as TunnelConnector | null,
  loaded: { services: false, runtimes: false, sites: false, catalog: false, projects: false },
  /** Set after Quit Zero2Dev: the daemon is gone on purpose, not offline. */
  stopped: false,
  reconnects: 0,
});

// Reactive lists. Mutate through the loaders / upsert helpers.
export const lists = $state({
  services: [] as Service[],
  runtimes: [] as Runtime[],
  sites: [] as Site[],
  /** The sites that have a public address right now (Share). */
  tunnels: [] as Tunnel[],
  /** The sites that have a public address right now (Share). */
  tunnels: [] as Tunnel[],
  /** Groups of services and sites (GET /api/projects). */
  projects: [] as Project[],
  catalog: [] as CatalogEntry[],
  /** What each service type needs (GET /api/kinds); loaded once. */
  kinds: [] as KindProfile[],
});

/**
 * The last crash of each service that crashed (`service.crashed`), by service id. An entry stays
 * until the user starts the service again by hand (or dismisses it): crash restarts keep it.
 */
export const crashes = $state<Record<string, ServiceCrashedEvent>>({});

/** Failures put away with Dismiss on the dashboard, by service id; the next start forgets it. */
export const dismissed = $state<Record<string, boolean>>({});
export function dismissCrash(id: string): void {
  delete crashes[id];
  dismissed[id] = true;
}

/** Failures put away with Dismiss on the dashboard, by service id; the next start forgets it. */
export const dismissed = $state<Record<string, boolean>>({});
export function dismissCrash(id: string): void {
  delete crashes[id];
  dismissed[id] = true;
}

/** Bumped on every `environment.changed` event: the Environment page reloads when it changes. */
export const envSignal = $state({ n: 0 });
/** Bumped on every `hosts.changed` event: the address settings and the address field read the hosts-file state again. */
/** Bumped on every `hosts.changed` event: the address settings and the address field read the hosts-file state again. */
export const hostsSignal = $state({ n: 0 });

export const jobs = $state<Record<string, Job>>({});
/** catalog id -> job id for installs started from this page */
export const installJobs = $state<Record<string, string>>({});
/** What is remembered for the steps after an update: versions kept on purpose, and when a default changed. */
export const updateNotes = $state(loadUpdateNotes());
/** What is remembered for the steps after an update: versions kept on purpose, and when a default changed. */
export const updateNotes = $state(loadUpdateNotes());
export const toasts = $state<Toast[]>([]);

// ---------- catalog versions ----------
export const catalogInfo = $state({
  status: null as CatalogStatus | null,
  refreshing: false,
});
let autoRefreshed = false;

export async function loadCatalogStatus(): Promise<CatalogStatus | null> {
  await load(api.catalogStatus, (v) => (catalogInfo.status = v));
  return catalogInfo.status;
}

/** Asks the publishers for new versions. `silent` suppresses the success toast (failures still toast). */
export async function refreshCatalog(silent = false): Promise<void> {
  if (catalogInfo.refreshing) return;
  catalogInfo.refreshing = true;
  try {
    const r = await api.refreshCatalog();
    catalogInfo.status = { checkedAt: r.checkedAt, sources: r.sources };
    await loadCatalog();
    if (!silent) toast("success", addedMessage(r.added));
  } catch (e) {
    handleError(e);
    toast("error", `Could not check for new versions: ${errMessage(e)}`);
  } finally {
    catalogInfo.refreshing = false;
  }
}

/** On the first visit to the Runtimes page: load the status and, if no check ever ran, check once (silently). */
export async function initCatalogStatus(): Promise<void> {
  const st = await loadCatalogStatus();
  if (st && st.checkedAt === null && !autoRefreshed) {
    autoRefreshed = true;
    await refreshCatalog(true);
  }
}

// ---------- toasts ----------
let toastSeq = 0;
export function toast(kind: Toast["kind"], text: string): void {
  if (app.stopped) return; // after Quit, failing requests are expected, not news
  const id = ++toastSeq;
  toasts.push({ id, kind, text });
  setTimeout(() => dismissToast(id), kind === "error" ? 9000 : 5000);
  if (toasts.length > 5) toasts.splice(0, toasts.length - 5);
}
export function dismissToast(id: number): void {
  const i = toasts.findIndex((t) => t.id === id);
  if (i >= 0) toasts.splice(i, 1);
}

export function errMessage(e: unknown): string {
  return e instanceof ApiError ? e.message : e instanceof Error ? e.message : String(e);
}

/** Runs an API action; shows a toast on failure. Returns undefined when it failed. */
export async function attempt<T>(fn: () => Promise<T>, okMessage?: string): Promise<T | undefined> {
  try {
    const r = await fn();
    markOnline();
    if (okMessage) toast("success", okMessage);
    return r;
  } catch (e) {
    handleError(e);
    toast("error", errMessage(e));
    return undefined;
  }
}

function markOnline() {
  if (app.conn !== "unauthorized") app.conn = "online";
}
function handleError(e: unknown) {
  if (e instanceof ApiError) {
    if (e.isNetwork) app.conn = "offline";
    else if (e.isAuth) app.conn = "unauthorized";
  }
}

// ---------- loaders ----------
async function load<T>(fn: () => Promise<T>, apply: (v: T) => void, key?: keyof typeof app.loaded): Promise<void> {
  try {
    apply(await fn());
    if (key) app.loaded[key] = true;
    markOnline();
  } catch (e) {
    handleError(e);
    if (!(e instanceof ApiError && (e.isNetwork || e.isAuth))) toast("error", errMessage(e));
  }
}

/** Counts what the stream says about services. */
let heard = 0;
/** What is heard while the list is on its way is newer than the list, which would undo it: a service that has just
 *  stopped would be "stopping" for good. The list is read once more then. */
export async function loadServices(): Promise<void> {
  for (let tries = 0; tries < 3; tries++) {
    const before = heard;
    await load(api.listServices, (v) => (lists.services = v), "services");
    if (heard === before) return;
  }
}
/** Counts what the stream says about services. */
let heard = 0;
/** What is heard while the list is on its way is newer than the list, which would undo it: a service that has just
 *  stopped would be "stopping" for good. The list is read once more then. */
export async function loadServices(): Promise<void> {
  for (let tries = 0; tries < 3; tries++) {
    const before = heard;
    await load(api.listServices, (v) => (lists.services = v), "services");
    if (heard === before) return;
  }
}
export const loadRuntimes = () => load(api.listRuntimes, (v) => (lists.runtimes = v), "runtimes");
export const loadSites = () => load(api.listSites, (v) => (lists.sites = v), "sites");
export const loadProjects = () => load(api.listProjects, (v) => (lists.projects = v), "projects");
export const loadCatalog = () => load(api.catalog, (v) => (lists.catalog = v), "catalog");
export const loadStatus = () => load(api.status, (v) => (app.status = v));
export const loadSettings = () => load(api.getSettings, (v) => (app.settings = v));
export const loadKinds = () => load(api.kinds, (v) => (lists.kinds = v));

// These two only add to what the pages say about a site, so a failure stays quiet.
export const loadHosts = () =>
  api.getHosts().then(
    (h) => void (app.hosts = h),
    () => void (app.hosts = null),
  );
export const loadTunnels = () =>
  api.listTunnels().then(
    (t) => void (lists.tunnels = t),
    () => void (lists.tunnels = []),
  );

let connectorAsked = 0;
/** Only the newest answer counts: "connecting" must not arrive after "connected" and stay. Quiet like the hosts file;
 *  a daemon without a manager says not_supported, and then nothing about own domains is shown. */
export function loadConnector(): Promise<void> {
  const asked = ++connectorAsked;
  return api.getConnector().then(
    (c) => {
      if (asked === connectorAsked) app.connector = c;
    },
    (e) => {
      const gone = e instanceof ApiError && (e.code === "not_supported" || e.status === 404);
      if (asked === connectorAsked && gone) app.connector = null;
    },
  );
}

export function loadAll(): Promise<unknown> {
  return Promise.all([
    loadStatus(),
    loadSettings(),
    loadServices(),
    loadRuntimes(),
    loadSites(),
    loadHosts(),
    loadTunnels(),
    loadConnector(),
    loadProjects(),
    loadCatalog(),
    loadKinds(),
  ]);
}

export function upsertService(s: Service): void {
  const i = lists.services.findIndex((x) => x.id === s.id);
  if (i >= 0) lists.services[i] = s;
  else lists.services.push(s);
  lists.services.sort((a, b) => a.name.localeCompare(b.name));
}

// ---------- logs ----------
let logSeq = 0;
class LogStore {
  /** Replaced wholesale on every flush (cheap: arrays are never proxied). */
  byService = $state.raw<Record<string, LogEntry[]>>({});
}
export const logs = new LogStore();
let pendingLogs: LogEntry[] = [];
let flushTimer: ReturnType<typeof setTimeout> | null = null;

function flushLogs() {
  flushTimer = null;
  if (!pendingLogs.length) return;
  const next = { ...logs.byService };
  for (const l of pendingLogs) {
    const arr = (next[l.serviceId] ??= []);
    next[l.serviceId] = arr.length >= MAX_LOG_LINES ? [...arr.slice(arr.length - MAX_LOG_LINES + 1), l] : [...arr, l];
  }
  pendingLogs = [];
  logs.byService = next;
}

function pushLog(e: LogLineEvent) {
  pendingLogs.push({ seq: ++logSeq, serviceId: e.serviceId, ts: e.ts, stream: e.stream, text: e.text });
  flushTimer ??= setTimeout(flushLogs, 80);
}

const logKey = (l: { ts: string; stream: string; text: string }) => `${l.ts}|${l.stream}|${l.text}`;

/** Loads the tail from the API and merges it with live lines already received. */
export async function seedLogs(serviceId: string, tail = 500): Promise<void> {
  const startedSeq = logSeq;
  try {
    const res = await api.serviceLogs(serviceId, tail);
    flushLogs();
    const seen = new Set(res.lines.map(logKey));
    const live = (logs.byService[serviceId] ?? []).filter((l) => l.seq > startedSeq && !seen.has(logKey(l)));
    const base: LogEntry[] = res.lines.map((l) => ({ ...l, serviceId, seq: ++logSeq }));
    logs.byService = { ...logs.byService, [serviceId]: [...base, ...live].slice(-MAX_LOG_LINES) };
    markOnline();
  } catch (e) {
    handleError(e);
    if (!(e instanceof ApiError && (e.isNetwork || e.isAuth))) toast("error", errMessage(e));
  }
}

export function clearLogs(serviceId?: string): void {
  flushLogs();
  if (serviceId) logs.byService = { ...logs.byService, [serviceId]: [] };
  else logs.byService = {};
}

// ---------- jobs ----------
const finishedJobs = new Set<string>();

function mergeJob(id: string, patch: Partial<Job>) {
  const base: Job = jobs[id] ?? {
    id,
    type: "install",
    state: "running",
    percent: 0,
    step: "",
    error: "",
    runtimeId: "",
  };
  jobs[id] = { ...base, ...patch, id };
}

function onJobProgress(e: JobProgressEvent) {
  if (finishedJobs.has(e.id)) return;
  mergeJob(e.id, { percent: e.percent, step: e.step, state: "running" });
}

async function onJobDone(e: JobDoneEvent) {
async function onJobDone(e: JobDoneEvent) {
  if (finishedJobs.has(e.id)) return;
  finishedJobs.add(e.id);
  // Database, snapshot and Import jobs report their result where they were started.
  const type = e.type ?? jobs[e.id]?.type;
  const install = !type || type === "install" || type === "import" || type === "xdebug";
  // The new lists first: a row that hears "done" before its new version is there would offer Install once more.
  if (install && e.state === "done") await Promise.all([loadRuntimes(), loadCatalog()]);
  // Database, snapshot and Import jobs report their result where they were started.
  const type = e.type ?? jobs[e.id]?.type;
  const install = !type || type === "install" || type === "import" || type === "xdebug";
  // The new lists first: a row that hears "done" before its new version is there would offer Install once more.
  if (install && e.state === "done") await Promise.all([loadRuntimes(), loadCatalog()]);
  mergeJob(e.id, {
    state: e.state,
    error: e.error,
    runtimeId: e.runtimeId,
    percent: e.state === "done" ? 100 : (jobs[e.id]?.percent ?? 0),
  });
  if (!install) return;
  if (!install) return;
  const entry = lists.catalog.find((c) => installJobs[c.id] === e.id);
  const label = entry?.name ?? (jobs[e.id]?.type === "xdebug" ? "Xdebug" : "Runtime");
  if (e.state === "done") toast("success", `${label} installed.`);
  else {
    const short = (e.error || "unknown error").slice(0, 160);
    toast(
      "error",
      `${label} failed: ${short}${(e.error || "").length > 160 ? "… (full text on the Runtimes page)" : ""}`,
    );
    void loadRuntimes();
    void loadCatalog();
  }
    void loadRuntimes();
    void loadCatalog();
  }
  void loadStatus();
}

/**
 * Starts an install. Returns the daemon's error instead of toasting so callers can react to
 * `unverified`; network and auth problems are still handled globally.
 */
export async function tryInstall(c: CatalogEntry, opts?: InstallOptions): Promise<ApiError | null> {
  try {
    const job = await api.installRuntime(c.id, opts);
    markOnline();
    trackJob(c.id, job);
    return null;
  } catch (e) {
    // It is being installed already (asked for before a reload, or in another window). The answer names the job:
    // follow that one instead of showing an error.
    const running = e instanceof ApiError && e.status === 409 ? /\((job_\w+)\)/.exec(e.message)?.[1] : undefined;
    const job = running ? await api.getJob(running).catch(() => undefined) : undefined;
    if (job) {
      trackJob(c.id, job);
      return null;
    }
    // It is being installed already (asked for before a reload, or in another window). The answer names the job:
    // follow that one instead of showing an error.
    const running = e instanceof ApiError && e.status === 409 ? /\((job_\w+)\)/.exec(e.message)?.[1] : undefined;
    const job = running ? await api.getJob(running).catch(() => undefined) : undefined;
    if (job) {
      trackJob(c.id, job);
      return null;
    }
    handleError(e);
    return e instanceof ApiError ? e : new ApiError(0, "unknown", errMessage(e));
  }
}

export async function installRuntime(c: CatalogEntry, opts?: InstallOptions): Promise<void> {
  const err = await tryInstall(c, opts);
  if (err) toast("error", err.message);
}

function trackJob(catalogId: string, job: Job) {
  installJobs[catalogId] = job.id;
  if (!finishedJobs.has(job.id)) mergeJob(job.id, job);
  pollJob(job.id);
}

/** Downloads Xdebug into a PHP runtime's ext folder. Returns the job id, or undefined after a toast. */
export async function installXdebug(runtimeId: string): Promise<string | undefined> {
  const job = await attempt(() => api.installXdebug(runtimeId));
  if (!job) return undefined;
  if (!finishedJobs.has(job.id)) mergeJob(job.id, job);
  pollJob(job.id);
  return job.id;
}

/** Imports a file the user downloaded. Throws ApiError so the dialog can show the message inline. */
export async function importRuntime(
  c: CatalogEntry,
  filePath: string,
  sha256: string,
  opts?: InstallOptions,
): Promise<void> {
  const job = await api.importRuntime({ catalogId: c.id, filePath, sha256: sha256.trim() || undefined, ...opts });
  markOnline();
  trackJob(c.id, job);
}

/** Safety net for a missed job.done event (for example while the stream is reconnecting). */
function pollJob(id: string) {
  const tick = async () => {
    if (finishedJobs.has(id)) return;
    try {
      const j = await api.getJob(id);
      if (j.state === "running") {
        mergeJob(id, j);
        setTimeout(tick, 2000);
      } else {
        void onJobDone({
        void onJobDone({
          id,
          state: j.state,
          error: j.error,
          runtimeId: j.runtimeId,
          type: j.type,
        });
      }
    } catch {
      setTimeout(tick, 3000);
    }
  };
  setTimeout(tick, 2500);
}

// ---------- events ----------
let conn: EventConnection | null = null;

function onEvent(type: EventType, d: unknown) {
  switch (type) {
    case "service.usage": {
      // One batch for every running service; a service that is not in it has stopped (0).
      const batch = d as ServiceUsage[];
      for (const s of lists.services) {
        const u = batch.find((x) => x.id === s.id);
        s.cpu = u ? u.cpu : 0;
        s.memBytes = u ? u.memBytes : 0;
      }
      break;
    }
    case "service.status": {
      heard++;
      heard++;
      const e = d as ServiceStatusEvent;
      const s = lists.services.find((x) => x.id === e.id);
      if (s) {
        s.state = e.state;
        s.pid = e.pid;
        s.startedAt = e.startedAt;
        s.lastError = e.lastError;
        s.restarts = e.restarts ?? s.restarts;
        // A start that is not a crash restart (restarts is back at 0) clears the crash badge.
        if ((e.state === "starting" || e.state === "running") && (e.restarts ?? 0) === 0) delete crashes[e.id];
        if (e.state === "starting") delete dismissed[e.id];
        if (e.state === "starting") delete dismissed[e.id];
        if (e.state === "failed" && e.lastError) toast("error", `${s.name} failed: ${e.lastError}`);
      }
      void loadStatus();
      break;
    }
    case "log.line":
      pushLog(d as LogLineEvent);
      break;
    case "job.progress":
      onJobProgress(d as JobProgressEvent);
      break;
    case "job.done":
      void onJobDone(d as JobDoneEvent);
      void onJobDone(d as JobDoneEvent);
      break;
    case "service.crashed": {
      const e = d as ServiceCrashedEvent;
      crashes[e.id] = e;
      break;
    }
    case "services.changed":
      heard++;
      heard++;
      void loadServices().then(() => {
        // A deleted service has nothing left to warn about.
        for (const id of Object.keys(crashes)) if (!lists.services.some((s) => s.id === id)) delete crashes[id];
      });
      void loadStatus();
      break;
    case "projects.changed":
      void loadProjects();
      break;
    case "environment.changed":
      envSignal.n++;
      break;
    case "hosts.changed":
      hostsSignal.n++;
      void loadHosts();
      void loadHosts();
      break;
    case "tunnel.changed":
      void loadTunnels();
      void loadConnector();
      break;
    case "runtimes.changed":
      void loadRuntimes();
      void loadCatalog();
      void loadStatus();
      break;
    case "sites.changed":
      void loadSites();
      // Turned on, the lines are written after this event, and hosts.changed says when they are there.
      if (!app.hosts?.enabled) void loadHosts();
      // Turned on, the lines are written after this event, and hosts.changed says when they are there.
      if (!app.hosts?.enabled) void loadHosts();
      void loadStatus();
      break;
  }
}

function startEvents() {
  conn?.stop();
  conn = new EventConnection({
    getTicket: async () => (await api.eventTicket()).ticket,
    createSource: (url) => new EventSource(url) as never,
    isAuthError: (e) => e instanceof ApiError && e.isAuth,
    onEvent,
    onState: (s) => {
      app.stream = s;
      if (s === "open" && app.conn === "offline") app.conn = "online";
      if (s === "retrying" && app.conn === "online") app.conn = "offline";
      if (s === "unauthorized") app.conn = "unauthorized";
    },
    onOpen: (reconnect) => {
      if (reconnect) app.reconnects++;
      // Also the first time: what changed between reading the lists and this moment was not heard. Zero2Dev opens
      // the dashboard while it starts the services, and one that was up just then would be "starting" for good.
      void loadAll();
      if (reconnect) app.reconnects++;
      // Also the first time: what changed between reading the lists and this moment was not heard. Zero2Dev opens
      // the dashboard while it starts the services, and one that was up just then would be "starting" for good.
      void loadAll();
    },
  });
  conn.start();
}

// ---------- boot / auth ----------
let hashWatcher = false;
export function startApp(): void {
  onAuthFailure(() => {
    app.conn = "unauthorized";
  });
  if (!hashWatcher) {
    hashWatcher = true;
    // Opening the daemon's link in a tab that is already open only changes the hash.
    window.addEventListener("hashchange", () => {
      if (location.hash.startsWith("#token=")) {
        app.conn = "online";
        startApp();
      }
    });
  }
  consumeTokenFromHash();
  if (!getToken()) {
    app.phase = "notoken";
    return;
  }
  app.phase = "ready";
  void loadAll();
  startEvents();
}

export function submitToken(token: string): void {
  setToken(token.trim() || null);
  app.conn = "online";
  startApp();
}

export function forgetToken(): void {
  conn?.stop();
  setToken(null);
  app.phase = "notoken";
}

// ---------- appearance (theme + accent) ----------
const darkQuery = typeof matchMedia === "function" ? matchMedia("(prefers-color-scheme: dark)") : null;
/** The OS colour scheme, kept live for the "system" theme. */
export const appearance = $state({ prefersDark: darkQuery?.matches ?? false });
darkQuery?.addEventListener("change", (e) => (appearance.prefersDark = e.matches));

/** The saved theme and accent (defaults until the settings load or for an older daemon). */
export function currentAppearance(): { theme: ThemeMode; accent: string } {
  return { theme: normalizeMode(app.settings?.theme), accent: normalizeAccent(app.settings?.accent) };
}

let appliedKey = "";
function applyAppearance(): void {
  if (!app.settings || typeof document === "undefined") return; // until then the inline script in index.html has applied the cached theme
  const { theme, accent } = currentAppearance();
  const scheme = resolveScheme(theme, appearance.prefersDark);
  const key = `${theme}|${accent}|${scheme}`;
  if (key === appliedKey) return;
  appliedKey = key;
  const cache = themeCache(theme, accent);
  applyTheme(document.documentElement, cache[scheme], scheme, theme);
  const logo = logoColors(accent);
  document.querySelector('link[rel="icon"]')?.setAttribute("href", tabIcon(logo.from, logo.to));
  const logo = logoColors(accent);
  document.querySelector('link[rel="icon"]')?.setAttribute("href", tabIcon(logo.from, logo.to));
  try {
    localStorage.setItem(THEME_CACHE_KEY, JSON.stringify(cache)); // read by index.html on the next load: no flash
  } catch {
    /* storage blocked: the theme still applies, only the next load starts with the default */
  }
}
if (typeof document !== "undefined") {
  $effect.root(() => {
    $effect(() => applyAppearance());
  });
}

let appearanceSeq = 0;
/** Changes the theme and/or accent: applies at once, then saves. On failure it puts the old values back.
 *  Mutates app.settings in place so an open Settings form keeps its unsaved edits. */
export async function setAppearance(change: { theme?: ThemeMode; accent?: string }): Promise<boolean> {
  const s = app.settings;
  if (!s) return false;
  const before = { theme: s.theme, accent: s.accent };
  Object.assign(s, change);
  const seq = ++appearanceSeq;
  try {
    const r = await api.patchSettings(change);
    markOnline();
    if (seq === appearanceSeq && app.settings) Object.assign(app.settings, { theme: r.theme, accent: r.accent });
    return true;
  } catch (e) {
    handleError(e);
    if (seq === appearanceSeq && app.settings) Object.assign(app.settings, before);
    toast("error", errMessage(e));
    return false;
  }
}

/** Quit Zero2Dev: the daemon stops every service, then exits. Returns false when it refused. */
export async function quitDaemon(): Promise<boolean> {
  try {
    await api.shutdown();
  } catch (e) {
    // The daemon may close the connection while answering; anything but a clear refusal means it is stopping.
    if (e instanceof ApiError && !e.isNetwork) {
      toast("error", e.message);
      return false;
    }
  }
  conn?.stop();
  app.stopped = true;
  toasts.splice(0, toasts.length);
  return true;
}

/** Retry button on the offline / unauthorized banner. */
export async function retryConnection(): Promise<void> {
  app.conn = "online";
  await loadAll();
  if (app.stream !== "open") startEvents();
}

export async function makeDefaultRuntime(id: string): Promise<void> {
  const r = await attempt(() => api.setDefaultRuntime(id));
  if (!r) return;
  updateNotes.switched[r.kind] = new Date().toISOString();
  saveUpdateNotes(updateNotes);
  await loadRuntimes();
}

/** "Keep 26.13.1" after an update: its row stops asking about it. */
export function keepVersion(key: string): void {
  updateNotes.kept.push(key);
  saveUpdateNotes(updateNotes);
  if (!r) return;
  updateNotes.switched[r.kind] = new Date().toISOString();
  saveUpdateNotes(updateNotes);
  await loadRuntimes();
}

/** "Keep 26.13.1" after an update: its row stops asking about it. */
export function keepVersion(key: string): void {
  updateNotes.kept.push(key);
  saveUpdateNotes(updateNotes);
}
