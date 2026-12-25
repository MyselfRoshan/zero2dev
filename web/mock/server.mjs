// Dependency-free mock of the Zero2Dev daemon (docs/API.md) for UI development and tests.
//   node mock/server.mjs                 -> http://127.0.0.1:7000  (token: devtoken)
//   MOCK_PORT=7100 MOCK_EMPTY=1 node ... -> different port, no seed data
// Host/Origin are NOT enforced. If ../internal/webui/dist exists it is served at / (same origin).
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as databasesFeature from "./features/databases.mjs";
import * as detectFeature from "./features/detect.mjs";
import * as frameworksFeature from "./features/frameworks.mjs";
import * as migrationsFeature from "./features/migrations.mjs";
import * as newProjectFeature from "./features/newproject.mjs";
import * as projectFileFeature from "./features/projectfile.mjs";
import * as snapshotsFeature from "./features/snapshots.mjs";
import * as tasksFeature from "./features/tasks.mjs";
import { PHP_EXTENSIONS, PROFILES, preview, profileOf, validateSettings } from "./kinds.mjs";

const PORT = Number(process.env.MOCK_PORT || 7000);
const TOKEN = process.env.MOCK_TOKEN || "devtoken";
const EMPTY = process.env.MOCK_EMPTY === "1";
const DIST =
  process.env.MOCK_STATIC || path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../internal/webui/dist");
const started = Date.now();
// After POST /api/shutdown the mock answers 503 for a few seconds, like a daemon that has exited.
let stoppedAt = 0;
const id = (p) => `${p}_${randomBytes(4).toString("hex")}`;
const now = () => new Date().toISOString();

const state = {
  launches: [],
  services: [],
  runtimes: [],
  sites: [],
  tunnels: [],
  // The user's own tunnel (GET /api/tunnel). The tokens are kept and never sent back. With an API token, `made` says
  // whether there is a tunnel of Zero2Dev's own, and `records` which sites it made a DNS record for.
  connector: { token: "", apiToken: "", made: false, records: new Set(), keepOn: false, state: "off", error: "" },
  projects: [],
  settings: {
    apiPort: PORT,
    homeDir: "D:\\zero2dev\\bin\\data",
    domainSuffix: "localhost",
    proxyHttpPort: 8080,
    proxyHttpsPort: 8443,
    openBrowserOnStart: true,
    trustLocalCA: false,
    downloadProxy: "",
    siteServer: "caddy",
    hostsEnabled: false,
    theme: "system",
    accent: "#1677ff",
  },
  // The user's environment choices (all off), and a fake HKCU\Environment: the folders Zero2Dev
  // put on the user PATH, the variables it set, and the variables the user has of their own.
  env: {
    seeded: true,
    nodeFrom: "",
    path: [{ id: "envp_shims", source: "shims", enabled: false }],
    vars: [
      { id: "envv_java_home", name: "JAVA_HOME", source: "default", kind: "java", enabled: false },
      { id: "envv_goroot", name: "GOROOT", source: "default", kind: "go", enabled: false },
    ],
  },
  userEnv: { dirs: [], owned: [], vars: { GOROOT: "D:\\my\\go" }, ownedVars: {} },
};
const EXE_DIR = "D:\\zero2dev\\bin";
const installerLog = [];
function ilog(msg) {
  installerLog.push(`${now()} ${msg}`);
  if (installerLog.length > 1000) installerLog.shift();
}
const logs = new Map(); // serviceId -> lines[]
const procs = new Map(); // serviceId -> { timer, n }
const jobs = new Map();
const tickets = new Map();
const clients = new Set();

const THIS_PC = {
  os: process.env.MOCK_OS ? process.env.MOCK_OS.split("/")[0] : "windows",
  arch: process.env.MOCK_OS ? process.env.MOCK_OS.split("/")[1] : "amd64",
};

// ---- every kind has a version list: builtin entries plus entries "discovered" by a refresh ----
const KINDS = [
  "node",
  "go",
  "caddy",
  "php",
  "java",
  "python",
  "rust",
  "composer",
  "viteplus",
  "cloudflared",
  "nginx",
  "mariadb",
  "mysql",
  "postgres",
  "redis",
  "mailpit",
  "vscode",
  "vscodium",
  "notepadpp",
  "heidisql",
  "dbeaver",
];
const gh = (repo, tag, file) => `https://github.com/${repo}/releases/download/${tag}/${file}`;
function ext(kind, version, line, channel, source, o = {}) {
  const os = o.os || "windows";
  const arch = o.arch || "amd64";
  const urls = {
    node: `https://nodejs.org/dist/v${version}/node-v${version}-win-x64.zip`,
    go: `https://go.dev/dl/go${version}.windows-${arch === "arm64" ? "arm64" : "amd64"}.zip`,
    caddy: `https://github.com/caddyserver/caddy/releases/download/v${version}/caddy_${version}_windows_amd64.zip`,
    php: `https://windows.php.net/downloads/releases/php-${version}-Win32-vs16-x64.zip`,
    java: `https://github.com/adoptium/temurin${line}-binaries/releases/download/jdk-${version}%2B9/OpenJDK${line}U-jdk_x64_windows_hotspot_${version}_9.zip`,
    python: gh(
      "astral-sh/python-build-standalone",
      "20261026",
      `cpython-${version}+20261026-x86_64-pc-windows-msvc-install_only.tar.gz`,
    ),
    composer: `https://getcomposer.org/download/${version}/composer.phar`,
    rust: "https://static.rust-lang.org/rustup/dist/x86_64-pc-windows-gnu/rustup-init.exe",
    viteplus: gh("voidzero-dev/vite-plus", "v" + version, "vp-x86_64-pc-windows-msvc.zip"),
    cloudflared: gh("cloudflare/cloudflared", version, "cloudflared-windows-amd64.exe"),
    bruno: gh("usebruno/bruno", "v" + version, `bruno_${version}_x64_win.zip`),
    hoppscotch: gh("hoppscotch/releases", "v" + version + "-0", "Hoppscotch_Cloud_win_x64_portable.zip"),
    nginx: `https://nginx.org/download/nginx-${version}.zip`,
    mariadb: `https://downloads.mariadb.org/rest-api/mariadb/${version}/mariadb-${version}-winx64.zip`,
    mysql: `https://cdn.mysql.com/Downloads/MySQL-${line}/mysql-${version}-winx64.zip`,
    postgres: `https://get.enterprisedb.com/postgresql/postgresql-${version}-1-windows-x64-binaries.zip`,
    redis: gh("redis-windows/redis-windows", version, `Redis-${version}-Windows-x64-msys2.zip`),
    mailpit: gh("axllent/mailpit", "v" + version, "mailpit-windows-amd64.zip"),
    vscode: `https://vscode.download.prss.microsoft.com/dbazure/download/stable/x/VSCode-win32-x64-${version}.zip`,
    vscodium: gh("VSCodium/vscodium", version, `VSCodium-win32-x64-${version}.zip`),
    notepadpp: gh("notepad-plus-plus/notepad-plus-plus", "v" + version, `npp.${version}.portable.x64.zip`),
    heidisql: gh("HeidiSQL/HeidiSQL", "v" + version, `HeidiSQL_${version}_64_Portable.zip`),
    dbeaver: gh("dbeaver/dbeaver", version, `dbeaver-ce-${version}-windows-x86_64.zip`),
  };
  const label = {
    node: "Node.js",
    go: "Go",
    caddy: "Caddy",
    php: "PHP",
    java: "Java (Temurin)",
    python: "Python",
    composer: "Composer",
    rust: "Rust",
    viteplus: "Vite+",
    cloudflared: "cloudflared",
    bruno: "Bruno",
    hoppscotch: "Hoppscotch",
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
  }[kind];
  const unverified = kind === "nginx" || kind === "postgres" || (kind === "php" && version.startsWith("7."));
  return {
    id: `${kind}-${version}${os === "windows" ? "" : "-" + os}${arch === "amd64" ? "" : "-" + arch}`,
    kind,
    version,
    name: `${label} ${version}${arch === "arm64" ? " (ARM64)" : ""}`,
    url: urls[kind],
    checksum: unverified
      ? { type: "none" }
      : kind === "mysql"
        ? { type: "md5", value: "7b94489d5524dea9b27097068bea25a8" }
        : kind === "node"
          ? { type: "shasums", url: `https://nodejs.org/dist/v${version}/SHASUMS256.txt` }
          : { type: "sha256", value: "ab".repeat(32) },
    binaryRelPath: {
      node: "node.exe",
      go: "bin/go.exe",
      caddy: "caddy.exe",
      php: "php.exe",
      java: "bin/java.exe",
      python: "python.exe",
      composer: "composer.bat",
      rust: "cargo/bin/cargo.exe",
      viteplus: "vp.exe",
      cloudflared: "cloudflared.exe",
      bruno: "Bruno.exe",
      hoppscotch: "hoppscotch-desktop.exe",
      nginx: "nginx.exe",
      mariadb: "bin/mariadbd.exe",
      mysql: "bin/mysqld.exe",
      postgres: "bin/postgres.exe",
      redis: "redis-server.exe",
      mailpit: "mailpit.exe",
      vscode: "Code.exe",
      vscodium: "VSCodium.exe",
      notepadpp: "notepad++.exe",
      heidisql: "heidisql.exe",
      dbeaver: "dbeaver.exe",
    }[kind],
    stripComponents: ["node", "go", "python", "nginx", "mariadb", "mysql", "postgres", "redis", "dbeaver"].includes(
      kind,
    )
      ? 1
      : 0,
    os,
    arch,
    line,
    channel,
    source,
    unverified,
  };
}
const BUILTIN = [
  ext("node", "26.13.1", "26", "lts", "builtin"),
  ext("node", "20.18.0", "20", "lts", "builtin"),
  ext("go", "1.23.3", "1.23", "stable", "builtin"),
  ext("go", "1.23.3", "1.23", "stable", "builtin", { arch: "arm64" }),
  ext("caddy", "2.8.4", "2.8", "stable", "builtin"),
  ext("php", "8.3.12", "8.3", "stable", "builtin"),
  ext("php", "8.2.24", "8.2", "stable", "builtin"),
  ext("php", "7.4.33", "7.4", "stable", "builtin"),
  ext("php", "7.1.33", "7.1", "stable", "builtin"),
  ext("php", "8.3.12", "8.3", "stable", "builtin", { os: "linux", arch: "arm64" }),
  ext("java", "21.0.4", "21", "lts", "builtin"),
  ext("java", "17.0.12", "17", "lts", "builtin"),
  ext("python", "3.13.18", "3.13", "stable", "builtin"),
  ext("python", "3.12.16", "3.12", "stable", "builtin"),
  ext("composer", "2.11.1", "2", "stable", "builtin"),
  ext("rust", "1.100.0", "", "stable", "builtin"),
  ext("viteplus", "1.6.0", "", "", "builtin"),
  ext("cloudflared", "2026.12.0", "", "", "builtin"),
  ext("bruno", "4.3.0", "", "", "builtin"),
  ext("hoppscotch", "26.10.1", "", "", "builtin"),
  ext("nginx", "1.26.2", "1.26", "stable", "builtin"),
  ext("mariadb", "11.4.13", "11.4", "lts", "builtin"),
  ext("mysql", "8.4.13", "8.4", "lts", "builtin"),
  ext("postgres", "17.11", "17", "", "builtin"),
  ext("redis", "8.10.3", "", "", "builtin"),
  ext("mailpit", "1.33.0", "", "", "builtin"),
  ext("vscode", "1.145.0", "", "", "builtin"),
  ext("vscodium", "1.143.17232", "", "", "builtin"),
  ext("notepadpp", "8.9.8.1", "", "", "builtin"),
  ext("heidisql", "12.22", "", "", "builtin"),
  ext("dbeaver", "26.2.4", "", "", "builtin"),
];
const REMOTE = [
  ext("node", "26.14.0", "26", "lts", "remote"),
  ext("go", "1.23.4", "1.23", "stable", "remote"),
  ext("caddy", "2.9.1", "2.9", "stable", "remote"),
  ext("php", "8.4.1", "8.4", "stable", "remote"),
  ext("php", "8.3.13", "8.3", "stable", "remote"),
  ext("java", "21.0.5", "21", "lts", "remote"),
  ext("java", "17.0.13", "17", "lts", "remote"),
  ext("python", "3.13.19", "3.13", "stable", "remote"),
  ext("nginx", "1.27.2", "1.27", "mainline", "remote"),
  ext("mariadb", "11.8.5", "11.8", "lts", "remote"),
  ext("postgres", "18.6", "18", "", "remote"),
  ext("vscode", "1.145.1", "", "", "remote"),
  ext("mailpit", "1.34.0", "", "", "remote"),
];
const discovered = new Set();
const SOURCES = {
  node: "nodejs.org",
  go: "go.dev",
  caddy: "api.github.com",
  php: "windows.php.net",
  java: "api.adoptium.net",
  python: "github.com/astral-sh/python-build-standalone",
  composer: "getcomposer.org",
  rust: "static.rust-lang.org",
  viteplus: "github.com/voidzero-dev/vite-plus",
  cloudflared: "github.com/cloudflare/cloudflared",
  bruno: "github.com/usebruno/bruno",
  hoppscotch: "github.com/hoppscotch/releases",
  nginx: "nginx.org",
  mariadb: "downloads.mariadb.org",
  postgres: "www.enterprisedb.com",
  vscode: "update.code.visualstudio.com",
  redis: "github.com/redis-windows/redis-windows",
  mailpit: "github.com/axllent/mailpit",
  vscodium: "github.com/VSCodium/vscodium",
  notepadpp: "github.com/notepad-plus-plus/notepad-plus-plus",
  heidisql: "github.com/HeidiSQL/HeidiSQL",
  dbeaver: "github.com/dbeaver/dbeaver",
};
let sourceStatus = [];
let checkedAt = null;
let refreshCount = 0;
const cmpV = (a, b) => {
  const x = a.split(".").map(Number);
  const y = b.split(".").map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] || 0) - (y[i] || 0);
    if (d) return d;
  }
  return 0;
};
function fullCatalog() {
  const all = [...BUILTIN, ...REMOTE.filter((c) => discovered.has(c.id))];
  return all
    .map((c) => ({
      ...c,
      latest: !all.some(
        (o) =>
          o.kind === c.kind &&
          o.os === c.os &&
          o.arch === c.arch &&
          o.line === c.line &&
          cmpV(o.version, c.version) > 0,
      ),
    }))
    .sort(
      (a, b) =>
        KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind) ||
        (a.os === "windows" ? 0 : 1) - (b.os === "windows" ? 0 : 1) ||
        cmpV(b.version, a.version),
    );
}
const findEntry = (id) => fullCatalog().find((c) => c.id === id);
function statusRows(failing = "") {
  // MySQL has no source: its entries are pinned in the built-in manifest.
  return KINDS.filter((kind) => SOURCES[kind]).map((kind) => ({
    kind,
    name: SOURCES[kind],
    ok: kind !== failing,
    count: fullCatalog().filter((c) => c.kind === kind).length,
    error: kind === failing ? `could not reach ${SOURCES[kind]}` : "",
    checkedAt: checkedAt || "",
  }));
}
sourceStatus = statusRows();

const DETECT = [
  { kind: "node", version: "20.11.1", binary: "C:\\Program Files\\nodejs\\node.exe" },
  { kind: "go", version: "1.22.5", binary: "C:\\Program Files\\Go\\bin\\go.exe" },
  { kind: "php", version: "8.3.12", binary: "C:\\tools\\php\\php.exe" },
  { kind: "nginx", version: "1.25.3", binary: "C:\\tools\\nginx\\nginx.exe" },
  { kind: "java", version: "21.0.4", binary: "C:\\Program Files\\Java\\jdk-21\\bin\\java.exe" },
];

function newService(input) {
  // Like the daemon: args without settings (a pre-settings client or seed) are the whole command line.
  const customArgs =
    input.kind !== "custom" && (input.customArgs ?? (input.settings === undefined && (input.args ?? []).length > 0));
  return {
    settings: {},
    dependsOn: [],
    databaseId: "",
    envFile: "",
    restartOnCrash: false,
    restartLimit: 5,
    ...input,
    customArgs,
    id: id("svc"),
    restarts: 0,
    state: "stopped",
    pid: 0,
    startedAt: null,
    lastError: "",
  };
}
function siteView(s) {
  const port = s.https ? state.settings.proxyHttpsPort : state.settings.proxyHttpPort;
  const standard = s.https ? 443 : 80; // like sites.URL: the port the browser assumes is left out
  return { ...s, url: `${s.https ? "https" : "http"}://${s.domain}${port === standard ? "" : ":" + port}` };
}

if (!EMPTY) {
  state.runtimes.push({
    id: id("rt"),
    kind: "node",
    version: "20.11.1",
    name: "Node.js 20.11.1",
    binary: DETECT[0].binary,
    source: "registered",
    installedAt: now(),
    default: true,
  });
  state.services.push(
    newService({
      name: "Docs site",
      kind: "node",
      command: "",
      args: ["server.js", "--port", "{port}"],
      cwd: "C:\\work\\docs",
      env: { NODE_ENV: "development" },
      port: 3000,
      healthPath: "/",
      runtimeId: "",
      autostart: false,
    }),
    newService({
      name: "Worker",
      kind: "custom",
      command: "C:\\tools\\worker.exe",
      args: [],
      cwd: "C:\\work\\worker",
      env: {},
      port: 0,
      healthPath: "",
      runtimeId: "",
      autostart: true,
    }),
  );
}

// ---------- helpers ----------
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function send(res, status, body) {
  if (status === 204) {
    res.writeHead(204);
    return res.end();
  }
  const json = JSON.stringify(body);
  res.writeHead(status, { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(json) });
  res.end(json);
}
const fail = (res, status, code, message) => send(res, status, { error: { code, message } });
async function readBody(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  if (!chunks.length) return undefined;
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}
function emit(type, data = {}) {
  const frame = `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const c of clients) c.write(frame);
}
function dropTunnel(siteId) {
  const before = state.tunnels.length;
  state.tunnels = state.tunnels.filter((t) => t.siteId !== siteId);
  if (state.tunnels.length !== before) emit("tunnel.changed");
}
/** The domains the mock's Cloudflare account has. */
const ZONES = ["example.com", "example.org"];
const hasTunnelToken = () => (state.connector.apiToken ? state.connector.made : !!state.connector.token);
const connectorView = () => ({
  state: state.connector.state,
  mode: state.connector.apiToken ? "api" : "token",
  hasToken: hasTunnelToken(),
  hasApiToken: !!state.connector.apiToken,
  keepOn: state.connector.keepOn,
  error: state.connector.error,
  service: `http://127.0.0.1:${state.settings.proxyHttpPort}`,
});
let connecting;
/** "connecting", and "connected" a moment later, like cloudflared; or "off". */
function setConnector(on) {
  clearTimeout(connecting);
  state.connector.state = on ? "connecting" : "off";
  state.connector.error = "";
  emit("tunnel.changed");
  if (on)
    connecting = setTimeout(() => {
      state.connector.state = "connected";
      emit("tunnel.changed");
    }, 600);
}
function sitesChanged() {
  const before = state.tunnels.length;
  state.tunnels = state.tunnels.filter((t) => state.sites.some((s) => s.id === t.siteId && s.enabled));
  if (state.tunnels.length !== before) emit("tunnel.changed");
  emit("sites.changed");
  // the lines follow the sites, and are written after that event
  if (state.settings.hostsEnabled) setTimeout(() => emit("hosts.changed"), 20);
  // the lines follow the sites, and are written after that event
  if (state.settings.hostsEnabled) setTimeout(() => emit("hosts.changed"), 20);
}
// ---- Environment page (the daemon's internal/envreg, in miniature) ----
const ENV_RESERVED = new Set([
  "PATH",
  "PATHEXT",
  "COMSPEC",
  "SYSTEMROOT",
  "WINDIR",
  "TEMP",
  "TMP",
  "USERPROFILE",
  "APPDATA",
]);
const dirName = (f) => f.replace(/[\\/][^\\/]*$/, "");
function envRuntimeValue(rt) {
  return rt.kind === "java" || rt.kind === "go" ? dirName(dirName(rt.binary)) : dirName(rt.binary);
}
function envDefaultOf(kind) {
  const all = state.runtimes.filter((r) => r.kind === kind);
  return all.find((r) => r.default) ?? all[0];
}
// The commands each kind's folder gives a terminal (envreg's shimmed list).
const ENV_COMMANDS = {
  node: ["node", "npm", "npx"],
  php: ["php"],
  java: ["java", "javac", "jar"],
  go: ["go", "gofmt"],
  mysql: ["mysql", "mysqldump"],
  mariadb: ["mariadb", "mysql", "mariadb-dump"],
  postgres: ["psql", "pg_dump", "pg_restore"],
  redis: ["redis-cli"],
};
function envCommands(p) {
  if (p.source === "shims") {
    const kinds = Object.keys(ENV_COMMANDS).filter((k) => envDefaultOf(k));
    return [...new Set(kinds.flatMap((k) => ENV_COMMANDS[k]))].sort((a, b) => a.localeCompare(b));
  }
  if (p.source === "runtime") {
    const rt = state.runtimes.find((r) => r.id === p.runtimeId);
    return rt ? [...(ENV_COMMANDS[rt.kind] ?? [])].sort((a, b) => a.localeCompare(b)) : [];
  }
  return /tools/i.test(p.dir ?? "") ? ["fd", "rg"] : [];
}
function envResolvePath(p) {
  if (p.source === "shims") return { value: state.settings.homeDir + "\\shims" };
  if (p.source === "custom") return { value: p.dir };
  const rt = state.runtimes.find((r) => r.id === p.runtimeId);
  return rt ? { value: dirName(rt.binary) } : { value: "", problem: "That runtime was removed." };
}
function envResolveVar(v) {
  if (v.source === "custom") return { value: v.value ?? "" };
  const rt = v.source === "default" ? envDefaultOf(v.kind) : state.runtimes.find((r) => r.id === v.runtimeId);
  // like envreg.goFolderVar: GOBIN, GOPATH and GOCACHE of the default Go are Zero2Dev's Go folders
  const goFolder = { GOBIN: "\\go\\path\\bin", GOPATH: "\\go\\path", GOCACHE: "\\go\\cache" }[
    String(v.name).toUpperCase()
  ];
  if (rt && v.source === "default" && v.kind === "go" && goFolder) return { value: state.settings.homeDir + goFolder };
  if (rt) return { value: envRuntimeValue(rt) };
  return {
    value: "",
    problem: v.source === "default" ? `No ${v.kind} runtime is installed.` : "That runtime was removed.",
  };
}
const sameDir = (a, b) => a.replace(/[\\/]+$/, "").toLowerCase() === b.replace(/[\\/]+$/, "").toLowerCase();
function envView() {
  const u = state.userEnv;
  return {
    config: state.env,
    report: {
      supported: true,
      shimsDir: state.settings.homeDir + "\\shims",
      path: state.env.path.map((p) => {
        const r = envResolvePath(p);
        return {
          id: p.id,
          dir: r.value,
          present: !!r.value && u.dirs.some((d) => sameDir(d, r.value)),
          owned: !!r.value && u.owned.some((d) => sameDir(d, r.value)),
          ...(r.problem ? { problem: r.problem } : {}),
          commands: envCommands(p),
        };
      }),
      vars: state.env.vars.map((v) => {
        const r = envResolveVar(v);
        const has = Object.hasOwn(u.vars, v.name);
        return {
          id: v.id,
          name: v.name,
          value: r.value,
          ...(has ? { current: u.vars[v.name] } : {}),
          hasCurrent: has,
          owned: has && u.ownedVars[v.name]?.toLowerCase() === u.vars[v.name].toLowerCase(),
          ...(r.problem ? { problem: r.problem } : {}),
        };
      }),
    },
  };
}
// Validates like envreg.Validate, stores the config and applies it to the fake user environment.
function envApply(body) {
  const bad = (message) => ({ status: 400, code: "bad_request", message });
  if (!body || !Array.isArray(body.path) || !Array.isArray(body.vars)) return bad("path and vars are required");
  const nodeFrom = String(body.nodeFrom ?? "")
    .toLowerCase()
    .trim();
  if (!["", "zero2dev", "viteplus"].includes(nodeFrom)) return bad('nodeFrom must be "zero2dev" or "viteplus"');
  const ids = new Set();
  const mk = (id, prefix) => {
    id = id || `${prefix}_${randomBytes(4).toString("hex")}`;
    if (!new RegExp(`^${prefix}_[A-Za-z0-9_]{1,40}$`).test(id) || ids.has(id)) return null;
    ids.add(id);
    return id;
  };
  const path = [];
  const seenDirs = new Set();
  for (const [i, p] of body.path.entries()) {
    const item = { id: mk(p.id, "envp"), source: String(p.source ?? "").toLowerCase(), enabled: !!p.enabled };
    if (!item.id) return bad(`folder ${i + 1}: not a valid item id`);
    if (item.source === "shims") {
      if (path.some((x) => x.source === "shims")) return bad("the shims folder is listed twice");
    } else if (item.source === "runtime") {
      item.runtimeId = String(p.runtimeId ?? "");
      if (!item.runtimeId) return bad(`folder ${i + 1}: choose a runtime`);
      if (item.enabled && !state.runtimes.some((r) => r.id === item.runtimeId))
        return bad(`folder ${i + 1}: the runtime ${item.runtimeId} is not installed any more`);
    } else if (item.source === "custom") {
      item.dir = String(p.dir ?? "").trim();
      if (!/^([A-Za-z]:[\\/]|\\\\[^\\])/.test(item.dir))
        return bad(`folder ${i + 1}: "${item.dir}" is not a full path like C:\\tools\\bin`);
      if (/[%;"]/.test(item.dir))
        return bad(`folder ${i + 1}: the folder has a %, ; or " in its name and cannot go on PATH`);
      const key = item.dir.replace(/[\\/]+$/, "").toLowerCase();
      if (seenDirs.has(key)) return bad(`folder ${i + 1} is listed twice`);
      seenDirs.add(key);
    } else return bad(`folder ${i + 1}: the source must be shims, runtime or custom`);
    path.push(item);
  }
  const vars = [];
  const names = new Set();
  for (const [i, v] of body.vars.entries()) {
    const item = {
      id: mk(v.id, "envv"),
      name: String(v.name ?? "").trim(),
      source: String(v.source ?? "").toLowerCase(),
      enabled: !!v.enabled,
    };
    if (!item.id) return bad(`variable ${i + 1}: not a valid item id`);
    if (!/^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(item.name))
      return bad(`variable ${i + 1}: "${item.name}" is not a valid name`);
    if (ENV_RESERVED.has(item.name.toUpperCase()))
      return bad(`variable ${i + 1}: ${item.name} is used by Windows or Zero2Dev and cannot be set here`);
    if (names.has(item.name.toUpperCase())) return bad(`the variable ${item.name} is listed twice`);
    names.add(item.name.toUpperCase());
    if (item.source === "default") {
      if (!["node", "php", "java", "go", "mysql", "mariadb", "postgres", "redis"].includes(v.kind))
        return bad(`variable ${item.name}: choose which runtime kind it follows`);
      item.kind = v.kind;
    } else if (item.source === "runtime") {
      item.runtimeId = String(v.runtimeId ?? "");
      if (!item.runtimeId) return bad(`variable ${item.name}: choose a runtime`);
      if (item.enabled && !state.runtimes.some((r) => r.id === item.runtimeId))
        return bad(`variable ${item.name}: the runtime ${item.runtimeId} is not installed any more`);
    } else if (item.source === "custom") {
      item.value = String(v.value ?? "");
      if (item.enabled && !item.value.trim()) return bad(`variable ${item.name}: enter a value`);
    } else return bad(`variable ${item.name}: the source must be default, runtime or custom`);
    vars.push(item);
  }
  state.env = { seeded: true, nodeFrom: nodeFrom === "zero2dev" ? "" : nodeFrom, path, vars };

  // Apply to the fake user environment: what is on is added, what Zero2Dev added and is no longer wanted leaves.
  const u = state.userEnv;
  const want = path
    .filter((p) => p.enabled)
    .map((p) => envResolvePath(p).value)
    .filter(Boolean);
  // Like envreg.placeDirs: Zero2Dev's folders go back as one block, in the chosen order, where they were.
  let at = u.dirs.findIndex((d) => u.owned.some((o) => sameDir(o, d)));
  const kept = u.dirs.filter((d) => !u.owned.some((o) => sameDir(o, d)));
  if (at < 0) at = 0;
  const block = [];
  for (const w of want) if (!kept.some((d) => sameDir(d, w)) && !block.some((b) => sameDir(b, w))) block.push(w);
  u.dirs = [...kept.slice(0, at), ...block, ...kept.slice(at)];
  u.owned = block;
  const wantVars = {};
  for (const v of vars)
    if (v.enabled) {
      const r = envResolveVar(v);
      if (r.value) wantVars[v.name] = r.value;
    }
  for (const name of Object.keys(u.ownedVars)) {
    if (u.vars[name]?.toLowerCase() === u.ownedVars[name].toLowerCase() && wantVars[name] === undefined) {
      delete u.vars[name];
      delete u.ownedVars[name];
    }
  }
  for (const [name, value] of Object.entries(wantVars)) {
    if (!Object.hasOwn(u.vars, name) || u.ownedVars[name]?.toLowerCase() === u.vars[name].toLowerCase()) {
      u.vars[name] = value;
      u.ownedVars[name] = value;
    }
  }
  return null;
}

function addLog(svc, stream, text) {
  const line = { ts: now(), stream, text };
  const arr = logs.get(svc.id) ?? [];
  arr.push(line);
  if (arr.length > 2000) arr.shift();
  logs.set(svc.id, arr);
  emit("log.line", { serviceId: svc.id, ...line });
}
const isAbs = (p) => /^[A-Za-z]:[\\/]/.test(p) || p.startsWith("/") || p.startsWith("\\\\");

const DB_KINDS = ["mariadb", "mysql", "postgres", "redis"];
// Like the daemon: dependsOn / databaseId must exist, databaseId must be a database, no loops.
function validateLinks(b, selfId) {
  const byId = new Map(state.services.map((x) => [x.id, x]));
  const deps = (x) => [...new Set([...(x.dependsOn ?? []), x.databaseId].filter(Boolean))];
  if (b.dependsOn !== undefined && !Array.isArray(b.dependsOn)) return "dependsOn must be a list";
  for (const d of b.dependsOn ?? []) {
    if (selfId && d === selfId) return "a service cannot depend on itself";
    if (!byId.has(d)) return `dependency ${d} not found`;
  }
  if (b.databaseId) {
    if (selfId && b.databaseId === selfId) return "a service cannot use itself as its database";
    const db = byId.get(b.databaseId);
    if (!db) return `database ${b.databaseId} not found`;
    if (!DB_KINDS.includes(db.kind)) return `service "${db.name}" is not a database`;
  }
  const limit = b.restartLimit ?? 0;
  if (!Number.isInteger(limit) || limit < 0 || limit > 20) return "restartLimit must be 1-20";
  const ef = String(b.envFile ?? "").trim();
  if (ef) {
    if (isAbs(ef) || ef.includes(":") || ef.startsWith("/") || ef.startsWith("\\"))
      return "envFile must be a path relative to the service folder";
    if (ef.split(/[\\/]/).includes("..")) return "envFile must stay inside the service folder (no ..)";
  }
  // loop check on the graph as it would be saved
  const NEW = "(new)";
  const nodes = new Map(state.services.filter((x) => x.id !== selfId).map((x) => [x.id, deps(x)]));
  nodes.set(selfId || NEW, deps(b));
  const colour = new Map();
  const path = [];
  const visit = (n) => {
    colour.set(n, 1);
    path.push(n);
    for (const d of nodes.get(n) ?? []) {
      if (!nodes.has(d)) continue;
      if (colour.get(d) === 1) return [...path.slice(path.indexOf(d)), d];
      if (!colour.has(d)) {
        const c = visit(d);
        if (c) return c;
      }
    }
    path.pop();
    colour.set(n, 2);
    return null;
  };
  for (const n of nodes.keys()) {
    if (colour.has(n)) continue;
    const c = visit(n);
    if (c) {
      const nameOf = (x) => (x === NEW || x === selfId ? b.name : byId.get(x)?.name);
      return `these services depend on each other in a loop: ${c.map(nameOf).join(" -> ")}`;
    }
  }
  return null;
}
function validateService(b, selfId = "") {
  const kinds = [
    "custom",
    "node",
    "php",
    "go",
    "java",
    "python",
    "rust",
    "caddy",
    "nginx",
    "mariadb",
    "mysql",
    "postgres",
    "redis",
    "mailpit",
  ];
  const allowed = [
    "name",
    "kind",
    "command",
    "args",
    "settings",
    "customArgs",
    "cwd",
    "env",
    "port",
    "healthPath",
    "runtimeId",
    "autostart",
    "dependsOn",
    "databaseId",
    "envFile",
    "restartOnCrash",
    "restartLimit",
    "id",
  ];
  if (!b || typeof b !== "object") return "invalid JSON body";
  for (const k of Object.keys(b)) if (!allowed.includes(k)) return `unknown field ${k}`;
  if (typeof b.name !== "string" || b.name.trim().length < 1 || b.name.length > 64)
    return "name must be 1-64 characters";
  if (!kinds.includes(b.kind)) return "kind must be one of " + kinds.join(", ");
  if (b.kind === "custom" && !b.command) return "command is required for custom services";
  const legacy = b.settings === undefined && (b.args || []).length > 0;
  if (b.kind !== "custom" && !b.customArgs && !legacy) {
    const err = validateSettings(b.kind, b.settings || {});
    if (err) return err;
  }
  const folder = profileOf(b.kind)?.folder.use ?? "required";
  if (b.cwd || folder === "required") {
    if (typeof b.cwd !== "string" || !isAbs(b.cwd)) return "cwd must be an absolute path";
    if (b.cwd.includes("nonexistent")) return `cwd ${b.cwd} does not exist`;
  }
  if (!Number.isInteger(b.port ?? 0) || (b.port ?? 0) < 0 || (b.port ?? 0) > 65535) return "port must be 0-65535";
  return validateLinks(b, selfId);
}
function normalizeService(b) {
  const legacy = b.settings === undefined && (b.args || []).length > 0;
  return {
    name: b.name.trim(),
    kind: b.kind,
    command: b.command || "",
    args: b.args || [],
    settings: { ...b.settings },
    customArgs: b.kind !== "custom" && (!!b.customArgs || legacy),
    cwd: b.cwd || "",
    env: b.env || {},
    port: b.port || 0,
    healthPath: b.healthPath || "",
    runtimeId: b.runtimeId || "",
    autostart: !!b.autostart,
    dependsOn: [...new Set(b.dependsOn ?? [])],
    databaseId: b.databaseId || "",
    envFile: String(b.envFile ?? "").trim(),
    restartOnCrash: !!b.restartOnCrash,
    restartLimit: b.restartLimit || 5,
  };
}

function setState(svc, st, extra = {}) {
  Object.assign(svc, { state: st }, extra);
  emit("service.status", {
    id: svc.id,
    state: svc.state,
    pid: svc.pid,
    startedAt: svc.startedAt,
    lastError: svc.lastError,
    restarts: svc.restarts ?? 0,
  });
}

// Why a service cannot start right now (the daemon answers 409 with this), or "".
function startProblem(svc) {
  if (svc.port > 0) {
    const other = state.services.find(
      (s) => s !== svc && s.port === svc.port && (s.state === "running" || s.state === "starting"),
    );
    if (other) return `port ${svc.port} is already in use by ${other.name}`;
  }
  if (svc.kind !== "custom" && !svc.command && !state.runtimes.some((r) => r.kind === svc.kind) && svc.kind !== "node")
    return `no ${svc.kind} runtime found: register or install one first`;
  return "";
}
const isActive = (svc) => svc.state === "running" || svc.state === "starting";
const tierOf = (k) => (DB_KINDS.includes(k) ? 1 : k === "caddy" || k === "nginx" ? 2 : 0);
const depsOf = (svc) => [...new Set([...(svc.dependsOn ?? []), svc.databaseId].filter(Boolean))];
// A project's start order, like supervisor.Sequence: the members as listed, except that a member
// moves down to just after the last member it needs (transitively, also through non-members).
function startSequence(memberIds) {
  const byId = new Map(state.services.map((s) => [s.id, s]));
  const list = [...new Set(memberIds)].filter((id) => byId.has(id));
  const reach = (id) => {
    const seen = new Set();
    const walk = (x) => {
      for (const d of depsOf(byId.get(x))) {
        if (byId.has(d) && !seen.has(d)) {
          seen.add(d);
          walk(d);
        }
      }
    };
    walk(id);
    return seen;
  };
  const needs = new Map(list.map((m) => [m, reach(m)]));
  const out = [];
  while (out.length < list.length) {
    const next =
      list.find(
        (m) =>
          !out.includes(m) &&
          list.every((o) => o === m || out.includes(o) || !needs.get(m).has(o) || needs.get(o).has(m)),
      ) ?? list.find((m) => !out.includes(m));
    out.push(next);
  }
  return out;
}

function startProc(svc) {
  svc.restarts = 0;
  svc.lastError = "";
  setState(svc, "starting", { pid: 0, startedAt: null, lastError: "" });
  addLog(svc, "system", `starting ${svc.command || svc.kind} ${svc.args.join(" ")}`.trim());
  const entry = { timer: null, n: 0, boot: null };
  procs.set(svc.id, entry);
  entry.boot = setTimeout(() => {
    if (svc.command === "fail" || svc.name.toLowerCase().includes("crash")) {
      addLog(svc, "stderr", "Error: listen EADDRINUSE: address already in use");
      clearInterval(entry.timer);
      procs.delete(svc.id);
      // Like the daemon, an unexpected exit is announced (limit 0: no restart is planned; the mock never restarts).
      emit("service.crashed", {
        id: svc.id,
        name: svc.name,
        error: "exit status 1",
        attempt: 1,
        limit: 0,
        retryInSec: 0,
        gaveUp: false,
      });
      return setState(svc, "failed", { pid: 0, lastError: "exit status 1" });
    }
    setState(svc, "running", { pid: 4000 + Math.floor(Math.random() * 5000), startedAt: now() });
    for (const l of [
      "loading configuration",
      "connected to database (sqlite)",
      "migrations: 12 applied, 0 pending",
      "compiled 148 modules",
    ])
      addLog(svc, "stdout", l);
    addLog(svc, "stdout", svc.port ? `listening on http://127.0.0.1:${svc.port}` : "ready");
    entry.timer = setInterval(() => {
      entry.n++;
      if (entry.n % 7 === 0) addLog(svc, "stderr", `warn: slow response (${200 + entry.n}ms) GET /api/items`);
      else addLog(svc, "stdout", `GET /api/items 200 ${3 + (entry.n % 9)}ms`);
    }, 1000);
  }, 1200);
}
function stopProc(svc) {
  const entry = procs.get(svc.id);
  if (entry) {
    clearTimeout(entry.boot);
    clearInterval(entry.timer);
    procs.delete(svc.id);
  }
  setState(svc, "stopping");
  setTimeout(() => {
    addLog(svc, "system", "stopped");
    setState(svc, "stopped", { pid: 0, startedAt: null });
  }, 600);
}

const fileNameOf = (c) => c.url.split("/").pop();
const homepageOf = (c) =>
  c.kind === "php"
    ? "https://windows.php.net/download/"
    : c.kind === "java"
      ? "https://adoptium.net/temurin/releases/"
      : c.kind === "nginx"
        ? "https://nginx.org/en/download.html"
        : c.kind === "node"
          ? `https://nodejs.org/dist/v${c.version}/`
          : c.kind === "caddy"
            ? `https://github.com/caddyserver/caddy/releases/tag/v${c.version}`
            : "https://go.dev/dl/";

// The first runtime of a kind becomes its default.
function addRuntime(rt) {
  rt.default = !state.runtimes.some((r) => r.kind === rt.kind && r.default);
  state.runtimes.push(rt);
}

// Scenarios for testing failed jobs:
//  - installing node-20.18.0 fails while downloading (blocked network)
//  - importing a file whose path contains "locked" fails at Registering (antivirus)
const installing = new Map(); // catalog id -> its last job
const installing = new Map(); // catalog id -> its last job
function runInstall(entry, opts = {}) {
  const isImport = !!opts.filePath;
  let failAt = null;
  if (!isImport && entry.id === "node-20.18.0")
    failAt = {
      step: "Downloading",
      pct: 28,
      error: `Downloading: Get "${entry.url}": dial tcp 104.20.22.46:443: i/o timeout (after 3 attempts)`,
    };
  if (isImport && /locked/i.test(opts.filePath))
    failAt = {
      step: "Registering",
      pct: 96,
      error: `Registering: rename D:\\zero2dev\\bin\\data\\tmp\\stage-1\\${entry.binaryRelPath} D:\\zero2dev\\bin\\data\\runtimes\\${entry.id}\\${entry.binaryRelPath}: Access is denied (antivirus may be scanning the file; try again)`,
    };
  ilog(
    `${isImport ? "import" : "install"} start ${entry.id}${isImport ? ` file=${opts.filePath}` : ` url=${entry.url}`}`,
  );
  const job = {
    id: id("job"),
    type: isImport ? "import" : "install",
    state: "running",
    percent: 0,
    step: isImport ? "Importing" : "Downloading",
    error: "",
    runtimeId: "",
  };
  jobs.set(job.id, job);
  installing.set(entry.id, job);
  installing.set(entry.id, job);
  const steps = [
    [isImport ? "Importing" : "Downloading", 0, 70],
    ["Verifying", 70, 78],
    ["Extracting", 78, 94],
    ["Registering", 94, 99],
  ];
  let si = 0;
  let pct = 0;
  const t = setInterval(() => {
    const [name, , hi] = steps[si];
    pct = Math.min(hi, pct + (name === "Downloading" || name === "Importing" ? 7 : 5));
    job.step = name;
    job.percent = pct;
    emit("job.progress", { id: job.id, percent: pct, step: name });
    ilog(`${name} ${pct}%`);
    if (failAt && pct >= failAt.pct) {
      clearInterval(t);
      ilog(`ERROR ${failAt.error}`);
      Object.assign(job, { state: "failed", error: failAt.error });
      emit("job.done", { id: job.id, state: "failed", error: failAt.error, runtimeId: "" });
      return;
    }
    if (pct >= hi) si++;
    if (si >= steps.length) {
      clearInterval(t);
      const rt = {
        id: id("rt"),
        kind: entry.kind,
        version: entry.version,
        name: entry.name,
        binary: `D:\\zero2dev\\bin\\data\\runtimes\\${entry.id}\\${entry.binaryRelPath.replaceAll("/", "\\")}`,
        source: "installed",
        installedAt: now(),
        catalogId: entry.id,
      };
      addRuntime(rt);
      ilog(`done ${entry.id} -> ${rt.binary}`);
      Object.assign(job, { state: "done", percent: 100, runtimeId: rt.id, step: "Registering" });
      emit("job.done", { id: job.id, state: "done", error: "", runtimeId: rt.id });
      emit("runtimes.changed");
      if (rt.kind === "caddy" && !state.services.some((s) => s.kind === "caddy")) {
        state.services.push(
          newService({
            name: "Caddy",
            kind: "caddy",
            command: "",
            args: [],
            cwd: "D:\\zero2dev\\bin\\data",
            env: {},
            port: 0,
            healthPath: "",
            runtimeId: "",
            autostart: false,
          }),
        );
        emit("services.changed");
      }
      ensureSitesNginx();
    }
  }, 250);
  return job;
}

// Mirrors the daemon: with siteServer "nginx" and an nginx runtime, a managed "Nginx (sites)" service exists.
function ensureSitesNginx() {
  if (state.settings.siteServer !== "nginx") return;
  if (!state.runtimes.some((r) => r.kind === "nginx")) return;
  if (state.services.some((s) => s.kind === "nginx" && s.args.includes("{home}/config/nginx.conf"))) return;
  state.services.push(
    newService({
      name: "Nginx (sites)",
      kind: "nginx",
      command: "",
      args: ["-p", "{home}/nginx/", "-c", "{home}/config/nginx.conf"],
      cwd: "D:\\zero2dev\\bin\\data",
      env: {},
      port: 0,
      healthPath: "",
      runtimeId: "",
      autostart: false,
    }),
  );
  emit("services.changed");
}

// ---------- 0.0.5 feature modules ----------
// fakeJob runs a job like the daemon's internal/jobs: it walks through steps (each ~ms long),
// publishing job.progress, then job.done; work (may be async, may throw) runs at the end and
// may return fields to set on the job (path, projectId ...). Returns the job as started.
function fakeJob({ type, fields = {}, steps = ["Working"], ms = 400, work }) {
  const job = {
    id: id("job"),
    type,
    state: "running",
    percent: 0,
    step: steps[0],
    error: "",
    runtimeId: "",
    ...fields,
  };
  jobs.set(job.id, job);
  void (async () => {
    for (let i = 0; i < steps.length; i++) {
      await sleep(ms);
      Object.assign(job, { step: steps[i], percent: Math.round(((i + 1) / (steps.length + 1)) * 100) });
      emit("job.progress", { id: job.id, percent: job.percent, step: job.step });
    }
    try {
      Object.assign(job, (await work?.(job)) ?? {}, { state: "done", percent: 100, error: "" });
    } catch (e) {
      Object.assign(job, { state: "failed", error: e instanceof Error ? e.message : String(e) });
    }
    const { id: jid, state: st, error, runtimeId, serviceId, projectId, snapshotId, migrationId, path: jpath } = job;
    emit("job.done", {
      id: jid,
      state: st,
      error,
      runtimeId,
      type,
      serviceId,
      projectId,
      snapshotId,
      migrationId,
      path: jpath,
    });
  })();
  return { ...job };
}
const FEATURES = [
  databasesFeature,
  snapshotsFeature,
  migrationsFeature,
  tasksFeature,
  detectFeature,
  frameworksFeature,
  newProjectFeature,
  projectFileFeature,
];
const featureCtx = { state, emit, send, fail, id, now, sleep, procs, setState, addLog, startProc, stopProc, fakeJob };

// ---------- router ----------
async function api(req, res, url) {
  const p = url.pathname;
  const m = req.method;
  if (stoppedAt) return fail(res, 503, "stopped", "Zero2Dev has stopped");

  if (m === "GET" && p === "/api/events") {
    const t = tickets.get(url.searchParams.get("ticket"));
    tickets.delete(url.searchParams.get("ticket"));
    if (!t || t < Date.now()) return fail(res, 401, "unauthorized", "invalid or expired ticket");
    res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" });
    res.write(": hello\n\n");
    clients.add(res);
    const ping = setInterval(() => res.write(": ping\n\n"), 15000);
    req.on("close", () => {
      clearInterval(ping);
      clients.delete(res);
    });
    return;
  }

  if (req.headers.authorization !== `Bearer ${TOKEN}`)
    return fail(res, 401, "unauthorized", "missing or invalid access token");
  let m2;
  const body = m === "POST" || m === "PUT" ? await readBody(req).catch(() => null) : undefined;
  if (body === null) return fail(res, 400, "bad_request", "invalid JSON");
  // 0.0.5: each feature's routes live in their own module (mock/features/*.mjs).
  for (const f of FEATURES) if (await f.handle(featureCtx, m, p, body, res, url)) return;

  if (m === "POST" && p === "/api/events/ticket") {
    const ticket = randomBytes(16).toString("hex");
    tickets.set(ticket, Date.now() + 30000);
    return send(res, 200, { ticket });
  }
  if (m === "GET" && p === "/api/status") {
    return send(res, 200, {
      version: "0.0.7",
      uptimeSeconds: Math.floor((Date.now() - started) / 1000),
      os: THIS_PC.os,
      arch: THIS_PC.arch,
      homeDir: state.settings.homeDir,
      homeSource: process.env.MOCK_HOME_SOURCE || "exe",
      portable: (process.env.MOCK_HOME_SOURCE || "exe") === "exe",
      exeDir: EXE_DIR,
      folderPicker: process.env.MOCK_NO_PICKER !== "1",
      counts: {
        services: state.services.length,
        running: state.services.filter((s) => s.state === "running").length,
        runtimes: state.runtimes.length,
        sites: state.sites.length,
      },
    });
  }

  if (m === "POST" && p === "/api/shutdown") {
    if (process.env.MOCK_NO_QUIT !== "1") stoppedAt = Date.now();
    for (const svc of state.services) if (procs.has(svc.id)) stopProc(svc);
    return send(res, 202, { stopping: true });
  }

  // service types and command lines
  if (m === "GET" && p === "/api/kinds") return send(res, 200, PROFILES);
  if (m === "POST" && p === "/api/services/preview") {
    if (!profileOf(body?.kind)) return fail(res, 400, "bad_request", "kind must be a service kind");
    const svc = { ...normalizeService({ name: "x", ...body }), id: body.id || "svc_new" };
    return send(res, 200, preview(svc, { home: state.settings.homeDir, runtimes: state.runtimes }));
  }
  if (m === "GET" && (m2 = p.match(/^\/api\/services\/([^/]+)\/command$/))) {
    const svc = state.services.find((s) => s.id === m2[1]);
    if (!svc) return fail(res, 404, "not_found", `service ${m2[1]} not found`);
    return send(res, 200, preview(svc, { home: state.settings.homeDir, runtimes: state.runtimes }));
  }
  if (m === "GET" && p === "/api/project/scripts") {
    const dir = url.searchParams.get("dir") || "";
    if (!isAbs(dir)) return fail(res, 400, "bad_request", "dir must be an absolute path");
    return send(res, 200, { scripts: /docs|web|app/i.test(dir) ? ["build", "dev", "start"] : [] });
  }
  if ((m2 = p.match(/^\/api\/runtimes\/([^/]+)\/(php-extensions|xdebug)$/))) {
    const rt = state.runtimes.find((r) => r.id === m2[1]);
    if (!rt) return fail(res, 404, "not_found", `runtime ${m2[1]} not found`);
    if (rt.kind !== "php") return fail(res, 400, "bad_request", `${rt.name} is not a PHP runtime`);
    rt.exts ??= [...PHP_EXTENSIONS];
    if (m2[2] === "php-extensions" && m === "GET") {
      const extensions = rt.exts.map((n) => ({
        name: n,
        file: `php_${n}.dll`,
        zend: n === "opcache" || n === "xdebug",
      }));
      return send(res, 200, {
        runtimeId: rt.id,
        version: rt.version,
        extDir: rt.binary.replace(/[^\\]*$/, "ext"),
        managed: true,
        extensions,
        xdebug: rt.exts.includes("xdebug"),
      });
    }
    if (m2[2] === "xdebug" && m === "POST") {
      const job = {
        id: id("job"),
        type: "xdebug",
        state: "running",
        percent: 0,
        step: "Downloading",
        error: "",
        runtimeId: "",
      };
      jobs.set(job.id, job);
      ilog(`xdebug for ${rt.id} from https://xdebug.org/download`);
      const t = setInterval(() => {
        job.percent = Math.min(100, job.percent + 20);
        emit("job.progress", {
          id: job.id,
          percent: job.percent,
          step: job.percent < 90 ? "Downloading" : "Verifying",
        });
        if (job.percent >= 100) {
          clearInterval(t);
          rt.exts.push("xdebug");
          rt.exts.sort();
          Object.assign(job, { state: "done", runtimeId: rt.id, step: "Registering" });
          emit("job.done", { id: job.id, state: "done", error: "", runtimeId: rt.id });
        }
      }, 150);
      return send(res, 202, job);
    }
  }

  // services
  if (p === "/api/services") {
    if (m === "GET")
      return send(
        res,
        200,
        [...state.services].map(withUsage).sort((a, b) => a.name.localeCompare(b.name)),
      );
    if (m === "POST") {
      const err = validateService(body);
      if (err) return fail(res, 400, "bad_request", err);
      const svc = newService(normalizeService(body));
      state.services.push(svc);
      emit("services.changed");
      return send(res, 201, svc);
    }
  }
  // The literal bulk routes come before the generic /api/services/{id}... pattern below.
  // ?project=id limits them to that project's services (or sites); an unknown id is a 404.
  const projectParam = () => {
    const pid = url.searchParams.get("project");
    if (!pid) return { project: null };
    const project = state.projects.find((x) => x.id === pid);
    return project ? { project } : { error: true, pid };
  };
  if (m === "POST" && p === "/api/services/start-all") {
    const pp = projectParam();
    if (pp.error) return fail(res, 404, "not_found", `project ${pp.pid} not found`);
    // Like the daemon: dependencies first, then databases before apps; failed dependencies fail their dependents.
    const want = pp.project ? new Set(pp.project.serviceIds) : null;
    if (pp.project) {
      for (const sid of pp.project.siteIds) {
        const site = state.sites.find((x) => x.id === sid);
        if (site) site.enabled = true;
      }
      if (pp.project.siteIds.length) sitesChanged();
    }
    const started = [];
    const failed = [];
    // Like the daemon: a service starts once what it needs is running. One promise per service,
    // so a dependency shared by several services starts once.
    const settle = async (svc) => {
      while (svc.state === "starting") await sleep(25);
      return svc.state === "running";
    };
    const runs = new Map();
    const begin = (svc) => {
      if (!runs.has(svc.id)) runs.set(svc.id, run(svc));
      return runs.get(svc.id);
    };
    const run = async (svc) => {
      if (svc.state === "running") return true;
      if (svc.state === "starting") return settle(svc); // already coming up: not started by this call
      for (const d of depsOf(svc)) {
        const dep = state.services.find((x) => x.id === d);
        if (!dep) continue;
        if (!(await begin(dep))) {
          failed.push({ id: svc.id, name: svc.name, error: `${dep.name} did not start` });
          return false;
        }
      }
      const problem = startProblem(svc);
      if (problem) {
        failed.push({ id: svc.id, name: svc.name, error: problem });
        return false;
      }
      startProc(svc);
      if (!(await settle(svc))) {
        failed.push({ id: svc.id, name: svc.name, error: svc.lastError || "it stopped before it was ready" });
        return false;
      }
      started.push(svc.id);
      return true;
    };
    if (pp.project) {
      // A project starts in its own order: each member once the one above it is running or failed.
      for (const sid of startSequence(pp.project.serviceIds)) await begin(state.services.find((x) => x.id === sid));
    } else {
      // Everything at once; each service waits only for what it needs.
      const todo = state.services
        .filter((x) => !want || want.has(x.id))
        .sort((a, b) => tierOf(b.kind) - tierOf(a.kind));
      await Promise.all(todo.map(begin));
    }
    return send(res, 200, { started: started.sort((a, b) => a.localeCompare(b)), failed });
  }
  if (m === "POST" && p === "/api/services/stop-all") {
    const pp = projectParam();
    if (pp.error) return fail(res, 404, "not_found", `project ${pp.pid} not found`);
    // Like the daemon: apps first, then databases, then the site server; answers when they are down.
    const want = pp.project ? new Set(pp.project.serviceIds) : null;
    const stopped = [];
    if (pp.project) {
      // A project stops from the bottom of its start order up, one service at a time.
      for (const sid of startSequence(pp.project.serviceIds).reverse()) {
        const svc = state.services.find((x) => x.id === sid);
        if (!svc || !(isActive(svc) || svc.state === "stopping")) continue;
        if (svc.state !== "stopping") stopProc(svc);
        while (svc.state === "stopping") await sleep(25);
        if (svc.state === "stopped") stopped.push(svc.id);
      }
      // and its sites go off, like the daemon (one change, one site server restart)
      let off = 0;
      for (const site of state.sites)
        if (pp.project.siteIds.includes(site.id) && site.enabled) {
          site.enabled = false;
          off++;
        }
      if (off) sitesChanged();
      return send(res, 200, { stopped: stopped.sort((a, b) => a.localeCompare(b)), failed: [] });
    }
    for (let t = 0; t <= 2; t++) {
      const group = state.services.filter(
        (s) => (s.state === "running" || s.state === "starting") && tierOf(s.kind) === t && (!want || want.has(s.id)),
      );
      for (const svc of group) {
        stopProc(svc);
        stopped.push(svc.id);
      }
      if (group.length) await new Promise((r) => setTimeout(r, 700));
    }
    return send(res, 200, { stopped: stopped.sort((a, b) => a.localeCompare(b)), failed: [] });
  }
  if (m === "POST" && (p === "/api/sites/enable-all" || p === "/api/sites/disable-all")) {
    const pp = projectParam();
    if (pp.error) return fail(res, 404, "not_found", `project ${pp.pid} not found`);
    const on = p.endsWith("/enable-all");
    const want = pp.project ? new Set(pp.project.siteIds) : null;
    let changed = 0;
    for (const site of state.sites)
      if ((!want || want.has(site.id)) && site.enabled !== on) {
        site.enabled = on;
        changed++;
      }
    if (changed) sitesChanged();
    return send(res, 200, { changed });
  }
  if (m === "POST" && (m2 = p.match(/^\/api\/services\/([^/]+)\/terminal$/))) {
    const svc = state.services.find((s) => s.id === m2[1]);
    if (!svc) return fail(res, 404, "not_found", `service ${m2[1]} not found`);
    state.launches.push({ terminal: svc.id, dir: svc.cwd });
    return send(res, 204);
  }

  // projects: groups of services and sites
  const projectBody = () => {
    const b = body;
    if (!b || typeof b !== "object") return "invalid JSON body";
    for (const k of Object.keys(b)) if (!["name", "serviceIds", "siteIds"].includes(k)) return `unknown field ${k}`;
    if (typeof b.name !== "string" || b.name.trim().length < 1 || b.name.trim().length > 64)
      return "name must be 1-64 characters";
    for (const sid of b.serviceIds ?? [])
      if (!state.services.some((x) => x.id === sid)) return `service ${sid} not found`;
    for (const sid of b.siteIds ?? []) if (!state.sites.some((x) => x.id === sid)) return `site ${sid} not found`;
    return null;
  };
  const projectOf = (b) => ({
    name: b.name.trim(),
    serviceIds: [...new Set(b.serviceIds ?? [])],
    siteIds: [...new Set(b.siteIds ?? [])],
  });
  if (p === "/api/projects") {
    if (m === "GET") return send(res, 200, state.projects);
    if (m === "POST") {
      const err = projectBody();
      if (err) return fail(res, 400, "bad_request", err);
      const project = { id: id("prj"), ...projectOf(body) };
      state.projects.push(project);
      emit("projects.changed");
      return send(res, 201, project);
    }
  }
  if ((m2 = p.match(/^\/api\/projects\/([^/]+)$/))) {
    const project = state.projects.find((x) => x.id === m2[1]);
    if (!project) return fail(res, 404, "not_found", `project ${m2[1]} not found`);
    if (m === "PUT") {
      const err = projectBody();
      if (err) return fail(res, 400, "bad_request", err);
      Object.assign(project, projectOf(body));
      emit("projects.changed");
      return send(res, 200, project);
    }
    if (m === "DELETE") {
      state.projects = state.projects.filter((x) => x !== project);
      emit("projects.changed");
      return send(res, 204);
    }
  }
  if ((m2 = p.match(/^\/api\/services\/([^/]+)(?:\/(start|stop|restart|logs))?$/))) {
    const svc = state.services.find((s) => s.id === m2[1]);
    if (!svc) return fail(res, 404, "not_found", `service ${m2[1]} not found`);
    const action = m2[2];
    if (!action) {
      if (m === "GET") return send(res, 200, withUsage(svc));
      if (m === "PUT") {
        if (svc.state !== "stopped" && svc.state !== "failed")
          return fail(res, 409, "conflict", "cannot update a running service; stop it first");
        const err = validateService(body, svc.id);
        if (err) return fail(res, 400, "bad_request", err);
        Object.assign(svc, normalizeService(body));
        emit("services.changed");
        return send(res, 200, svc);
      }
      if (m === "DELETE") {
        if (procs.has(svc.id)) {
          clearTimeout(procs.get(svc.id).boot);
          clearInterval(procs.get(svc.id).timer);
          procs.delete(svc.id);
        }
        state.services = state.services.filter((s) => s !== svc);
        for (const o of state.services) {
          o.dependsOn = (o.dependsOn ?? []).filter((d) => d !== svc.id);
          if (o.databaseId === svc.id) o.databaseId = "";
        }
        for (const pr of state.projects) pr.serviceIds = pr.serviceIds.filter((x) => x !== svc.id);
        logs.delete(svc.id);
        emit("services.changed");
        emit("projects.changed");
        return send(res, 204);
      }
    }
    if (action === "logs" && m === "GET") {
      const tail = Math.min(5000, Number(url.searchParams.get("tail") || 500));
      return send(res, 200, { lines: (logs.get(svc.id) ?? []).slice(-tail) });
    }
    if (m === "POST" && (action === "start" || action === "restart")) {
      if (action === "start" && (svc.state === "running" || svc.state === "starting"))
        return fail(res, 409, "conflict", "service is already running");
      if (action === "restart" && procs.has(svc.id)) {
        clearTimeout(procs.get(svc.id).boot);
        clearInterval(procs.get(svc.id).timer);
        procs.delete(svc.id);
      }
      const problem = startProblem(svc);
      if (problem) return fail(res, 409, "conflict", problem);
      if (action === "start") {
        // Inactive dependencies start first, like the daemon.
        for (const d of depsOf(svc)) {
          const dep = state.services.find((x) => x.id === d);
          if (dep && !isActive(dep) && !startProblem(dep)) startProc(dep);
        }
      }
      startProc(svc);
      return send(res, 202, svc);
    }
    if (m === "POST" && action === "stop") {
      if (svc.state === "stopped") return send(res, 202, svc);
      stopProc(svc);
      return send(res, 202, svc);
    }
  }

  // runtimes
  if (m === "GET" && p === "/api/runtimes") return send(res, 200, state.runtimes);
  if (m === "GET" && p === "/api/runtimes/detect") {
    await sleep(400);
    return send(res, 200, DETECT);
  }
  if (m === "POST" && p === "/api/runtimes/register") {
    if (!body || !body.kind || !body.binary) return fail(res, 400, "bad_request", "kind and binary are required");
    if (!isAbs(body.binary)) return fail(res, 400, "bad_request", "binary must be an absolute path");
    if (body.binary.includes("nonexistent")) return fail(res, 400, "bad_request", `${body.binary} does not exist`);
    const version = body.version || "1.0.0";
    const kind = [
      "node",
      "php",
      "go",
      "java",
      "python",
      "rust",
      "composer",
      "viteplus",
      "cloudflared",
      "caddy",
      "nginx",
      "other",
    ].includes(body.kind)
      ? body.kind
      : "other";
    const rt = {
      id: id("rt"),
      kind,
      version,
      name: `${kind[0].toUpperCase()}${kind.slice(1)} ${version}`,
      binary: body.binary,
      source: "registered",
      installedAt: now(),
    };
    addRuntime(rt);
    emit("runtimes.changed");
    return send(res, 201, rt);
  }
  if (m === "GET" && p === "/api/installer/log") {
    const tail = Math.min(1000, Number(url.searchParams.get("tail") || 200));
    return send(res, 200, { lines: installerLog.slice(-tail) });
  }
  // Shared checks for install and import (docs/API.md amendment).
  const R = (fn, ...a) => (fn(res, ...a), true);
  const checks = (entry, body, allowed) => {
    const unknown = Object.keys(body).filter((k) => !allowed.includes(k));
    if (unknown.length) return R(fail, 400, "bad_request", `unknown field ${unknown[0]}`);
    if (entry.unverified && !body.acceptUnverified && !body.sha256)
      return R(
        fail,
        400,
        "unverified",
        `${entry.name}: the publisher gives no checksum for this download. Set acceptUnverified to install it anyway.`,
      );
    if (state.runtimes.some((r) => r.catalogId === entry.id))
      return R(fail, 409, "conflict", `${entry.name} is already installed`);
    const now = installing.get(entry.id);
    if (now?.state === "running") return R(fail, 409, "conflict", `${entry.id} is already being installed (${now.id})`);
    const now = installing.get(entry.id);
    if (now?.state === "running") return R(fail, 409, "conflict", `${entry.id} is already being installed (${now.id})`);
    return false;
  };
  if (m === "GET" && p === "/api/catalog/status") return send(res, 200, { checkedAt, sources: sourceStatus });
  if (m === "POST" && p === "/api/catalog/refresh") {
    await sleep(800);
    refreshCount++;
    const failing = refreshCount === 1 ? "java" : "";
    const added = [];
    for (const e of REMOTE)
      if (e.kind !== failing && !discovered.has(e.id)) {
        discovered.add(e.id);
        added.push(e.id);
      }
    checkedAt = now();
    sourceStatus = statusRows(failing);
    return send(res, 200, { checkedAt, sources: sourceStatus, added });
  }
  if (m === "POST" && p === "/api/runtimes/import") {
    const entry = findEntry(body?.catalogId);
    if (!entry) return fail(res, 404, "not_found", `catalog entry ${body?.catalogId} not found`);
    const fp = body.filePath || "";
    if (!isAbs(fp)) return fail(res, 400, "bad_request", "filePath must be an absolute path");
    if (fp.includes("nonexistent")) return fail(res, 400, "bad_request", `${fp} does not exist`);
    const base = fp.split(/[\\/]/).pop();
    if (base !== fileNameOf(entry))
      return fail(res, 400, "bad_request", `the file name should be ${fileNameOf(entry)}, got ${base}`);
    if (body.sha256 && !/^([0-9a-fA-F]{64}|[0-9a-fA-F]{128})$/.test(body.sha256))
      return fail(res, 400, "bad_request", "checksum must be a SHA-256 (64) or SHA-512 (128) hexadecimal digest");
    if (entry.os !== THIS_PC.os || entry.arch !== THIS_PC.arch)
      return fail(res, 409, "conflict", "this catalog entry is not supported on this machine");
    if (!body.sha256 && /nochecksum/i.test(fp))
      return fail(
        res,
        400,
        "bad_request",
        `Cannot verify the file because the published checksum could not be fetched. Paste the SHA-256 or SHA-512 for ${fileNameOf(entry)} from ${entry.checksum.url} into the checksum field.`,
      );
    if (checks(entry, body, ["catalogId", "filePath", "sha256", "acceptUnverified"])) return;
    return send(res, 202, runInstall(entry, { filePath: fp }));
  }
  if (m === "POST" && p === "/api/runtimes/install") {
    const entry = findEntry(body?.catalogId);
    if (!entry) return fail(res, 404, "not_found", `catalog entry ${body?.catalogId} not found`);
    if (entry.os !== THIS_PC.os || entry.arch !== THIS_PC.arch)
      return fail(res, 409, "conflict", "this catalog entry is not supported on this machine");
    if (checks(entry, body, ["catalogId", "acceptUnverified"])) return;
    return send(res, 202, runInstall(entry));
  }
  if ((m2 = p.match(/^\/api\/runtimes\/([^/]+)$/)) && m === "DELETE") {
    const rt = state.runtimes.find((r) => r.id === m2[1]);
    if (!rt) return fail(res, 404, "not_found", `runtime ${m2[1]} not found`);
    const user = state.services.find((s) => s.runtimeId === rt.id);
    if (user) return fail(res, 409, "conflict", `runtime is used by service ${user.name}`);
    // like a tunnel started in a terminal: an installed cloudflared is running until it is stopped with the removal
    if (rt.kind === "cloudflared" && rt.source === "installed" && url.searchParams.get("stopProcesses") !== "1")
      return fail(
        res,
        409,
        "in_use",
        `${rt.name} is in use: cloudflared.exe (process 14712) is running from its folder`,
      );
    // like a tunnel started in a terminal: an installed cloudflared is running until it is stopped with the removal
    if (rt.kind === "cloudflared" && rt.source === "installed" && url.searchParams.get("stopProcesses") !== "1")
      return fail(
        res,
        409,
        "in_use",
        `${rt.name} is in use: cloudflared.exe (process 14712) is running from its folder`,
      );
    state.runtimes = state.runtimes.filter((r) => r !== rt);
    if (rt.default) {
      const next = state.runtimes.find((r) => r.kind === rt.kind);
      if (next) next.default = true;
    }
    emit("runtimes.changed");
    return send(res, 204);
  }
  // Opening an editor or database tool: the mock only validates and answers 204.
  if ((m2 = p.match(/^\/api\/runtimes\/([^/]+)\/launch$/)) && m === "POST") {
    const rt = state.runtimes.find((r) => r.id === m2[1]);
    if (!rt) return fail(res, 404, "not_found", `runtime ${m2[1]} not found`);
    if (!["vscode", "vscodium", "notepadpp", "heidisql", "dbeaver", "bruno", "hoppscotch"].includes(rt.kind))
      return fail(res, 400, "bad_request", `${rt.name} is run as a service, not opened`);
    // An API client takes no folder and no database: a body is ignored (like the daemon).
    const b = ["bruno", "hoppscotch"].includes(rt.kind) ? {} : body || {};
    if (b.serviceId) {
      const svc = state.services.find((s) => s.id === b.serviceId);
      if (!svc) return fail(res, 404, "not_found", `service ${b.serviceId} not found`);
      if (!["mariadb", "mysql", "postgres"].includes(svc.kind) || !["heidisql", "dbeaver"].includes(rt.kind))
        return fail(res, 400, "bad_request", `${rt.name} cannot open ${svc.name}`);
    } else if (b.path && !isAbs(b.path)) return fail(res, 400, "bad_request", "path must be absolute");
    state.launches.push({ runtimeId: rt.id, ...b });
    res.writeHead(204);
    return res.end();
  }
  if ((m2 = p.match(/^\/api\/runtimes\/([^/]+)\/default$/)) && m === "POST") {
    const rt = state.runtimes.find((r) => r.id === m2[1]);
    if (!rt) return fail(res, 404, "not_found", `runtime ${m2[1]} not found`);
    for (const r of state.runtimes) if (r.kind === rt.kind) r.default = r === rt;
    emit("runtimes.changed");
    return send(res, 200, rt);
  }
  if (m === "GET" && p === "/api/catalog") {
    return send(
      res,
      200,
      fullCatalog().map((c) => ({
        ...c,
        homepage: homepageOf(c),
        fileName: fileNameOf(c),
        installed: state.runtimes.some((r) => r.catalogId === c.id),
        supported: c.os === THIS_PC.os && c.arch === THIS_PC.arch,
      })),
    );
  }
  if ((m2 = p.match(/^\/api\/jobs\/([^/]+)$/)) && m === "GET") {
    const j = jobs.get(m2[1]);
    return j ? send(res, 200, j) : fail(res, 404, "not_found", `job ${m2[1]} not found`);
  }

  // sites
  // like sites.CheckDomain: a host name with any ending, but not an IP address
  const domainOk = (d) =>
    /^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z0-9]([a-z0-9-]*[a-z0-9])?$/.test(d) && !/\.(?:\d+|0x[0-9a-f]*)$/.test(d);
  const validateSite = (b) => {
    if (!b || !b.name || !b.domain) return "name and domain are required";
    if (!domainOk(b.domain)) return `domain "${b.domain}" is not a valid hostname`;
    if (b.type === "static" && !isAbs(b.root || "")) return "root must be an absolute path";
    if (b.type === "proxy" && !b.serviceId && !b.upstreamPort) return "proxy sites need serviceId or upstreamPort";
    if (b.type === "php" && !state.services.some((s) => s.id === b.serviceId && s.kind === "php"))
      return "php sites need the serviceId of a php service";
    return null;
  };
  const domainTaken = (b, self) => {
    if (state.sites.some((s) => s !== self && s.domain === b.domain))
      return `domain ${b.domain} is already used by another site`;
    const at = state.sites.find((s) => s.publicHostname === b.domain);
    return at ? `domain ${b.domain} is already the public address of site "${at.name}"` : null;
  };
  const domainTaken = (b, self) => {
    if (state.sites.some((s) => s !== self && s.domain === b.domain))
      return `domain ${b.domain} is already used by another site`;
    const at = state.sites.find((s) => s.publicHostname === b.domain);
    return at ? `domain ${b.domain} is already the public address of site "${at.name}"` : null;
  };
  // Sharing a site through a Cloudflare quick tunnel, like internal/tunnel: it needs cloudflared and an enabled site
  // (and the running site server), starts without an address and gets one a moment later; it ends
  // after its duration, on Stop, or when the site goes off or is deleted.
  if (p === "/api/tunnels" && m === "GET") return send(res, 200, state.tunnels);
  if ((m2 = p.match(/^\/api\/sites\/([^/]+)\/share$/))) {
    const site = state.sites.find((x) => x.id === m2[1]);
    if (m === "DELETE") {
      if (!state.tunnels.some((t) => t.siteId === m2[1]))
        return fail(res, 404, "not_found", `site ${m2[1]} is not shared`);
      dropTunnel(m2[1]);
      return send(res, 204);
    }
    if (m === "POST") {
      const hours = Number(body?.hours ?? 4) || 4;
      if (hours < 1 || hours > 8) return fail(res, 400, "bad_request", "hours must be from 1 to 8");
      if (!site) return fail(res, 404, "not_found", `site ${m2[1]} not found`);
      if (!site.enabled) return fail(res, 409, "conflict", "Start the site first: a stopped site cannot be shared");
      if (!site.enabled) return fail(res, 409, "conflict", "Start the site first: a stopped site cannot be shared");
      if (!state.runtimes.some((r) => r.kind === "cloudflared"))
        return fail(res, 409, "conflict", "Install cloudflared on the Runtimes page first");
      const server = state.services.find((s) =>
        state.settings.siteServer === "nginx"
          ? s.kind === "nginx" && s.args?.includes("{home}/config/nginx.conf")
          : s.kind === "caddy",
      );
      if (server?.state !== "running")
        return fail(
          res,
          409,
          "conflict",
          "The site server is not running: start it on the Services page, then share the site",
        );
      const cur = state.tunnels.find((t) => t.siteId === site.id);
      if (cur && cur.state !== "failed") return send(res, 200, cur);
      state.tunnels = state.tunnels.filter((t) => t.siteId !== site.id);
      const started = new Date();
      const t = {
        siteId: site.id,
        domain: site.domain,
        url: "",
        state: "starting",
        hours,
        startedAt: started.toISOString(),
        endsAt: new Date(started.getTime() + hours * 3600000).toISOString(),
        ready: false,
      };
      state.tunnels.push(t);
      setTimeout(() => {
        if (state.tunnels.includes(t)) dropTunnel(t.siteId);
      }, hours * 3600000).unref();
      emit("tunnel.changed");
      // cloudflared prints the address first; this PC can look it up a moment later. A site whose domain starts with
      // "slow-" plays a network whose DNS does not find it (the daemon reports the problem after ~45 s, here at once).
      setTimeout(() => {
        if (!state.tunnels.includes(t)) return;
        t.state = "running";
        t.url = `https://${site.domain.replace(/[^a-z0-9]+/g, "-")}-demo.trycloudflare.com`;
        emit("tunnel.changed");
        setTimeout(() => {
          if (!state.tunnels.includes(t)) return;
          if (site.domain.startsWith("slow-")) t.problem = "lookup: no such host";
          else t.ready = true;
          emit("tunnel.changed");
        }, 900);
      }, 600);
      return send(res, 200, t);
    }
  }
  // The user's own domain: one cloudflared connector for all sites, run with the token they pasted.
  if (p === "/api/tunnel" && m === "GET") return send(res, 200, connectorView());
  if (p === "/api/tunnel" && m === "PUT") {
    state.connector.keepOn = !!body?.keepOn;
    emit("tunnel.changed");
    return send(res, 200, connectorView());
  }
  if (p === "/api/tunnel/token" && m === "PUT") {
    // the token alone, or the whole command that Cloudflare shows with it at the end
    const token = String(body?.token ?? "")
      .trim()
      .split(/\s+/)
      .pop();
    if (!/^eyJ[A-Za-z0-9+/_=-]{20,}$/.test(token))
      return fail(
        res,
        400,
        "bad_request",
        "That is not a tunnel token. Copy it from your tunnel's page in Cloudflare.",
      );
    state.connector.token = token;
    if (state.connector.state === "off") emit("tunnel.changed");
    else setConnector(true);
    return send(res, 200, connectorView());
  }
  if (p === "/api/tunnel/token" && m === "DELETE") {
    state.connector.token = "";
    state.connector.keepOn = false;
    setConnector(false);
    return send(res, 200, connectorView());
  }
  if (p === "/api/tunnel/api-token" && m === "PUT") {
    const token = String(body?.token ?? "").trim();
    if (!/^[A-Za-z0-9_-]{30,}$/.test(token) || token.startsWith("refused"))
      return fail(res, 400, "bad_request", "Cloudflare refused this API token. Copy it again, or make a new one.");
    if (token.startsWith("nozone"))
      return fail(
        res,
        409,
        "conflict",
        "This token can see no domain. Give it Zone: Read and DNS: Edit for your domain.",
      );
    if (token.startsWith("notunnel"))
      return fail(res, 409, "conflict", "This token may not manage tunnels. Give it Account: Cloudflare Tunnel: Edit.");
    // Replacing one API token with another keeps the tunnel; "other..." sees another account than the tunnel's.
    const replacing = !!state.connector.apiToken;
    if (replacing && state.connector.made && token.startsWith("other"))
      return fail(
        res,
        409,
        "conflict",
        "This token sees no domain of the account that has Zero2Dev's tunnel. Make it for that account, or remove the present API token first.",
      );
    state.connector.apiToken = token;
    if (replacing) emit("tunnel.changed");
    else {
      state.connector.made = false;
      state.connector.records.clear();
      setConnector(false);
    }
    return send(res, 200, connectorView());
  }
  if (p === "/api/tunnel/api-token" && m === "DELETE") {
    const forget = url.searchParams.get("forget") === "true";
    if (!forget) {
      await sleep(300);
      if (state.connector.apiToken.startsWith("stuck"))
        return fail(res, 502, "upstream", "Cloudflare: Authentication error");
      for (const s of state.sites) if (state.connector.records.has(s.id)) delete s.publicHostname;
    }
    state.connector.apiToken = "";
    state.connector.made = false;
    state.connector.records.clear();
    setConnector(false);
    sitesChanged();
    return send(res, 200, connectorView());
  }
  if (p === "/api/tunnel/zones" && m === "GET") {
    if (!state.connector.apiToken) return fail(res, 409, "conflict", "Save your Cloudflare API token first");
    return send(
      res,
      200,
      ZONES.map((name) => ({ name })),
    );
  }
  if (p === "/api/tunnel/start" && m === "POST") {
    if (state.connector.apiToken && !state.connector.made)
      return fail(res, 409, "conflict", "Give a site a public address first: Zero2Dev makes the tunnel with it");
    if (!hasTunnelToken()) return fail(res, 409, "conflict", "Paste your tunnel token first");
    if (!state.runtimes.some((r) => r.kind === "cloudflared"))
      return fail(res, 409, "conflict", "Install cloudflared on the Runtimes page first");
    if (state.connector.state === "off" || state.connector.state === "failed") setConnector(true);
    return send(res, 200, connectorView());
  }
  if (p === "/api/tunnel/stop" && m === "POST") {
    setConnector(false);
    return send(res, 200, connectorView());
  }
  if (m === "PUT" && (m2 = p.match(/^\/api\/sites\/([^/]+)\/public$/))) {
    const s = state.sites.find((x) => x.id === m2[1]);
    if (!s) return fail(res, 404, "not_found", `site ${m2[1]} not found`);
    const name = String(body?.hostname ?? "")
      .trim()
      .toLowerCase()
      .replace(/^https?:\/\//, "")
      .replace(/\/$/, "");
    const auto = !!state.connector.apiToken;
    if (!name) {
      if (auto) await sleep(600);
      delete s.publicHostname;
      state.connector.records.delete(s.id);
    } else {
      if (!domainOk(name) || name.endsWith(".localhost"))
        return fail(res, 400, "bad_request", `"${name}" is not a host name such as shop.example.com`);
      // The site server could not tell the two apart, and the app must hear http for one and https for the other.
      if (s.domain === name)
        return fail(
          res,
          409,
          "conflict",
          `${name} is already the local domain of this site: give the site another domain first`,
        );
      const local = state.sites.find((o) => o !== s && o.domain === name);
      if (local) return fail(res, 409, "conflict", `${name} is already the domain of site "${local.name}"`);
      const taken = state.sites.find((o) => o !== s && o.publicHostname === name);
      if (taken) return fail(res, 409, "conflict", `${name} is already the public address of site "${taken.name}"`);
      if (auto) {
        if (!ZONES.some((z) => name === z || name.endsWith(`.${z}`)))
          return fail(res, 409, "conflict", `${name} is not on a domain this API token can manage`);
        await sleep(600);
        if (name.startsWith("taken-record."))
          return fail(
            res,
            409,
            "conflict",
            `${name} already has a DNS record in Cloudflare. Remove it there first, or pick another name.`,
          );
        if (name.startsWith("cf-down.")) return fail(res, 502, "upstream", "Cloudflare: internal server error");
        state.connector.made = true;
        state.connector.records.add(s.id);
        if (state.connector.state === "off") setConnector(true);
      }
      s.publicHostname = name;
    }
    sitesChanged();
    return send(res, 200, siteView(s));
  }
  // The Windows hosts file, like internal/hosts: the user turns it on (one prompt in Windows), then the enabled
  // sites that are not *.localhost are kept in a block of it; Undo takes the block and the access back.
  const hostsWanted = () =>
    state.sites
      .filter((s) => s.enabled && !/(^|\.)localhost$/.test(s.domain))
      .map((s) => s.domain)
      .sort((a, b) => a.localeCompare(b));
  const hostsStatus = () => ({
    supported: true,
    enabled: !!state.settings.hostsEnabled,
    writable: !!state.hostsAccess,
    path: "C:\\Windows\\System32\\drivers\\etc\\hosts",
    wanted: hostsWanted(),
    entries: state.settings.hostsEnabled ? hostsWanted() : [],
    own: [],
    own: [],
    backup: state.hostsBackup ? state.settings.homeDir + "\\config\\hosts.backup" : "",
  });
  if (p === "/api/hosts" && m === "GET") return send(res, 200, hostsStatus());
  if (p === "/api/hosts/enable" && m === "POST") {
    state.hostsAccess = true;
    state.hostsBackup = true;
    state.settings.hostsEnabled = true;
    emit("hosts.changed");
    return send(res, 200, hostsStatus());
  }
  if (p === "/api/hosts/disable" && m === "POST") {
    state.settings.hostsEnabled = false;
    state.hostsAccess = false;
    emit("hosts.changed");
    return send(res, 200, hostsStatus());
  }
  if (p === "/api/sites/ports" && m === "GET") {
    // Like GET /api/sites/ports: the first look at port 80 finds IIS (as on many PCs); a second one
    // finds it stopped. Every other port is free.
    const q = new URL(req.url, "http://x").searchParams;
    const http = Number(q.get("http") || state.settings.proxyHttpPort);
    const https = Number(q.get("https") || state.settings.proxyHttpsPort);
    if (![http, https].every((n) => Number.isInteger(n) && n >= 1 && n <= 65535) || http === https)
      return fail(res, 400, "bad_request", "ports must be different numbers from 1 to 65535");
    state.portChecks = (state.portChecks ?? 0) + (http === 80 ? 1 : 0);
    const iis = http === 80 && state.portChecks === 1;
    const rep = (port, blocked) => ({
      port,
      free: !blocked,
      usable: !blocked,
      reserved: false,
      holders: blocked ? [{ pid: 4, name: "Internet Information Services (IIS)", program: "System", ours: false }] : [],
      advice: blocked
        ? [
            "Internet Information Services (IIS) holds port " + port + ".",
            'Stop it in Windows\' Services ("World Wide Web Publishing Service"), or in a command prompt started as administrator: `net stop w3svc`.',
          ]
        : [],
    });
    const ports = [rep(http, iis), rep(https, false)];
    return send(res, 200, { ports, ready: ports.every((x) => x.usable) });
  }
  if (p === "/api/sites") {
    if (m === "GET") return send(res, 200, state.sites.map(siteView));
    if (m === "POST") {
      const err = validateSite(body);
      if (err) return fail(res, 400, "bad_request", err);
      const taken = domainTaken(body, null);
      if (taken) return fail(res, 409, "conflict", taken);
      const taken = domainTaken(body, null);
      if (taken) return fail(res, 409, "conflict", taken);
      const s = {
        id: id("site"),
        name: body.name,
        domain: body.domain,
        type: body.type,
        root: body.root || "",
        serviceId: body.serviceId || "",
        upstreamPort: body.upstreamPort || 0,
        https: !!body.https,
        enabled: body.enabled !== false,
      };
      state.sites.push(s);
      sitesChanged();
      return send(res, 201, siteView(s));
    }
  }
  if (m === "POST" && (m2 = p.match(/^\/api\/sites\/([^/]+)\/(enable|disable)$/))) {
    const s = state.sites.find((x) => x.id === m2[1]);
    if (!s) return fail(res, 404, "not_found", `site ${m2[1]} not found`);
    s.enabled = m2[2] === "enable";
    sitesChanged();
    return send(res, 200, siteView(s));
  }
  if ((m2 = p.match(/^\/api\/sites\/([^/]+)$/))) {
    const s = state.sites.find((x) => x.id === m2[1]);
    if (!s) return fail(res, 404, "not_found", `site ${m2[1]} not found`);
    if (m === "PUT") {
      const err = validateSite(body);
      if (err) return fail(res, 400, "bad_request", err);
      const taken = domainTaken(body, s);
      if (taken) return fail(res, 409, "conflict", taken);
      const taken = domainTaken(body, s);
      if (taken) return fail(res, 409, "conflict", taken);
      Object.assign(s, {
        name: body.name,
        domain: body.domain,
        type: body.type,
        root: body.root || "",
        serviceId: body.serviceId || "",
        upstreamPort: body.upstreamPort || 0,
        https: !!body.https,
        enabled: body.enabled !== false,
      });
      sitesChanged();
      return send(res, 200, siteView(s));
    }
    if (m === "DELETE") {
      state.sites = state.sites.filter((x) => x !== s);
      sitesChanged();
      return send(res, 204);
    }
  }

  // The real daemon shows the Windows "Select Folder" dialog; the mock answers after a short pause
  // with the start folder (or a fixed one), or "cancelled" when the title asks for it.
  if (m === "POST" && p === "/api/dialog/folder") {
    if (!body) return fail(res, 400, "bad_request", "invalid body");
    await new Promise((r) => setTimeout(r, 400));
    if (/cancel/i.test(body.start || "")) return send(res, 200, { path: "", cancelled: true });
    return send(res, 200, { path: body.start || "C:\\work\\picked", cancelled: false });
  }
  if (p === "/api/environment") {
    if (m === "GET") return send(res, 200, envView());
    if (m === "PUT") {
      const err = envApply(body);
      if (err) return fail(res, err.status, err.code, err.message);
      emit("environment.changed");
      return send(res, 200, envView());
    }
  }
  if (p === "/api/settings") {
    if (m === "GET") return send(res, 200, state.settings);
    if (m === "PUT") {
      if (!body) return fail(res, 400, "bad_request", "invalid body");
      // Like the daemon: every field is optional (missing = unchanged).
      const b = { ...state.settings, ...body };
      const ok = (n) => Number.isInteger(n) && n > 0 && n < 65536;
      if (!ok(b.proxyHttpPort) || !ok(b.proxyHttpsPort))
        return fail(res, 400, "bad_request", "proxy ports must be 1-65535");
      if (b.downloadProxy && !/^https?:\/\/[^/\s]+$/.test(b.downloadProxy))
        return fail(res, 400, "bad_request", "downloadProxy must look like http://host:port");
      if (!b.domainSuffix) return fail(res, 400, "bad_request", "domainSuffix is required");
      if (b.siteServer !== undefined && b.siteServer !== "caddy" && b.siteServer !== "nginx")
        return fail(res, 400, "bad_request", "siteServer must be caddy or nginx");
      const theme = String(b.theme ?? "")
        .trim()
        .toLowerCase();
      if (!["system", "light", "dark"].includes(theme))
        return fail(res, 400, "bad_request", "theme must be system, light or dark");
      if (!/^#[0-9a-fA-F]{6}$/.test(String(b.accent)))
        return fail(res, 400, "bad_request", "accent must be a colour like #1677ff");
      Object.assign(state.settings, {
        domainSuffix: b.domainSuffix,
        proxyHttpPort: b.proxyHttpPort,
        proxyHttpsPort: b.proxyHttpsPort,
        openBrowserOnStart: !!b.openBrowserOnStart,
        trustLocalCA: !!b.trustLocalCA,
        downloadProxy: b.downloadProxy || "",
        siteServer: b.siteServer ?? state.settings.siteServer,
        theme,
        accent: String(b.accent).toLowerCase(),
      });
      ensureSitesNginx();
      return send(res, 200, state.settings);
    }
  }
  return fail(res, 404, "not_found", `no route for ${m} ${p}`);
}

const MIME = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".svg": "image/svg+xml",
  ".json": "application/json",
  ".png": "image/png",
  ".ico": "image/x-icon",
};
function serveStatic(req, res, url) {
  if (!fs.existsSync(path.join(DIST, "index.html"))) {
    res.writeHead(404, { "Content-Type": "text/plain" });
    return res.end("mock daemon: no UI build found; run `pnpm build` or use `pnpm dev`.");
  }
  let file = path.join(DIST, decodeURIComponent(url.pathname));
  if (!file.startsWith(DIST) || !fs.existsSync(file) || fs.statSync(file).isDirectory())
    file = path.join(DIST, "index.html");
  res.writeHead(200, { "Content-Type": MIME[path.extname(file)] || "application/octet-stream" });
  fs.createReadStream(file).pipe(res);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  try {
    if (url.pathname.startsWith("/api/")) await api(req, res, url);
    else serveStatic(req, res, url);
  } catch (e) {
    console.error(e);
    if (!res.headersSent) fail(res, 500, "internal", String(e?.message || e));
  }
});
// ---- CPU and memory per service (the daemon's internal/supervisor/usage.go, in miniature) ----
// Running services get plausible, slowly changing numbers; the rest are 0 (the dashboard shows "-").
const usageOf = new Map();
function sampleUsage(svc) {
  const prev = usageOf.get(svc.id) ?? { base: 60 + Math.floor(Math.random() * 300), n: 0 };
  prev.n++;
  prev.cpu = Math.round((1 + 6 * Math.abs(Math.sin(prev.n / 3)) + Math.random() * 3) * 10) / 10;
  prev.memBytes = Math.round((prev.base + prev.n * 0.4 + Math.random() * 6) * 1024 * 1024);
  usageOf.set(svc.id, prev);
  return prev;
}
function withUsage(svc) {
  if (svc.state !== "running") return { ...svc, cpu: 0, memBytes: 0 };
  const u = usageOf.get(svc.id) ?? sampleUsage(svc);
  return { ...svc, cpu: u.cpu, memBytes: u.memBytes };
}
let usageSent = false;
function tickUsage() {
  const batch = [];
  const live = new Set();
  for (const svc of state.services) {
    if (svc.state !== "running") continue;
    live.add(svc.id);
    const u = sampleUsage(svc);
    batch.push({ id: svc.id, cpu: u.cpu, memBytes: u.memBytes });
  }
  for (const id of usageOf.keys()) if (!live.has(id)) usageOf.delete(id);
  if (batch.length || usageSent) emit("service.usage", batch); // one final empty batch when the last one stops
  usageSent = batch.length > 0;
}
setInterval(tickUsage, 1500).unref();
server.listen(PORT, "127.0.0.1", () => {
  console.log(`mock daemon on http://127.0.0.1:${PORT}/#token=${TOKEN}`);
});
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => process.exit(0));
