import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import profiles from "../../../internal/kinds/profiles.json?raw";
import tray from "../../../internal/tray/tray_windows.go?raw";
import {
  HELP_GROUPS,
  HELP_TOPICS,
  HELP_TRY,
  HELP_WORDS,
  bugReport,
  fill,
  helpHref,
  helpTopic,
  helpVars,
  searchHelp,
  searchTitled,
  telling,
  textParts,
  topicActions,
  topicsForNow,
  withoutPrivate,
  type BugReportInput,
  type HelpTopic,
} from "./help";
import { TOURS, tourById } from "./tours";
import type { HostsStatus, Runtime, Service, Settings, Site, Status } from "./types";

const status = {
  version: "0.0.7",
  os: "windows",
  arch: "amd64",
  homeDir: "D:\\zero2dev\\data",
  homeSource: "exe",
  exeDir: "D:\\zero2dev",
} as Status;
const settings = { siteServer: "caddy", proxyHttpPort: 8080, proxyHttpsPort: 8443 } as Settings;
const vars = helpVars(status, settings);

const service = (o: Partial<Service>) =>
  ({ id: "svc_1", name: "Shop API", kind: "node", state: "stopped", args: [], env: {}, ...o }) as Service;
const site = (o: Partial<Site>) => ({ id: "s1", name: "Shop", domain: "shop.localhost", enabled: true, ...o }) as Site;
const runtime = (kind: string, o: Partial<Runtime> = {}) => ({ id: kind, kind, version: "1.0", ...o }) as Runtime;

/** Everything a topic shows, before the {placeholders} are filled in. */
const texts = (t: HelpTopic): string[] => [
  t.title,
  ...[t.answer, t.warn, t.linesIn].filter((x) => x !== undefined),
  ...(t.steps ?? []),
  ...(t.notes ?? []),
  ...(t.lines ?? []).flatMap((l) => [l.label, l.text]),
  ...(t.actions ?? []).flatMap((a) => [a.label, a.href ?? ""]),
];

describe("the topics", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("have an id of their own, a group and an answer", () => {
    expect(new Set(HELP_TOPICS.map((t) => t.id)).size).toBe(HELP_TOPICS.length);
    expect(new Set(HELP_TOPICS.map((t) => t.title)).size).toBe(HELP_TOPICS.length);
    for (const t of HELP_TOPICS) {
      expect(t.id).toMatch(/^[a-z]+(-[a-z]+)*$/);
      expect(HELP_GROUPS.map((g) => g.id)).toContain(t.group);
      expect(t.answer ?? t.steps, t.id).toBeTruthy();
      expect((t.steps ?? []).length, `${t.id}: short enough to follow`).toBeLessThanOrEqual(5);
      expect(t.title.length, `${t.id}: one line of a column`).toBeLessThanOrEqual(46);
    }
    // the page shows them group by group, in this order
    expect([...new Set(HELP_TOPICS.map((t) => t.group))]).toEqual(HELP_GROUPS.map((g) => g.id));
  });

  it("follow the house style: no facts joined by middle dots, no long dashes", () => {
    for (const s of [...HELP_TOPICS.flatMap(texts), ...HELP_WORDS.map((w) => w.text)])
      expect(s).not.toMatch(/[\u00b7\u2013\u2014]/);
  });

  it("lead to pages, tutorials and topics that exist", async () => {
    vi.stubGlobal("location", { hash: "" });
    vi.stubGlobal("window", { addEventListener: () => {} });
    const { parseHash } = await import("./router.svelte");
    const links = [
      ...HELP_TOPICS.flatMap((t) => (t.actions ?? []).flatMap((a) => (a.href ? [fill(a.href, vars)] : []))),
      ...HELP_WORDS.map((w) => w.href),
    ];
    for (const href of links) {
      if (href.startsWith("https://")) continue;
      // an unknown page is the dashboard
      expect(href.startsWith("#/") && parseHash(href).name, href).not.toBe("dashboard");
    }
    for (const t of HELP_TOPICS) {
      if (t.tour) expect(tourById(t.tour), t.id).toBeDefined();
      for (const id of t.see ?? []) expect(id !== t.id && helpTopic(id), `${t.id} -> ${id}`).toBeTruthy();
    }
    expect(parseHash(helpHref("port")).name).toBe("help");
  });

  it("call things what they are called on the screen", () => {
    const sources = import.meta.glob<string>(["../**/*.{svelte,ts}", "!../**/*.test.ts", "!../**/[Hh]elp*"], {
      query: "?raw",
      import: "default",
      eager: true,
    });
    const screen = [...Object.values(sources), profiles, tray].join("\n");
    const names = HELP_TOPICS.flatMap(texts)
      .flatMap(textParts)
      .filter((p) => p.as === "name" && !p.text.includes("{"));
    expect(names.length).toBeGreaterThan(100);
    expect([...new Set(names.map((p) => p.text))].filter((n) => !screen.includes(n))).toEqual([]);
  });

  it("fill in what holds on this PC", () => {
    for (const s of HELP_TOPICS.flatMap(texts)) expect(fill(s, vars)).not.toMatch(/\{\w+\}/);
    expect(vars).toMatchObject({
      logs: "D:\\zero2dev\\data\\logs",
      token: "D:\\zero2dev\\data\\token",
      ca: "D:\\zero2dev\\data\\caddy\\data\\caddy\\pki\\authorities\\local\\root.crt",
      cmdLine: 'call "D:\\zero2dev\\data\\shims\\activate.cmd"',
      server: "Caddy",
      shop: "http://shop.localhost:8080",
      shopHttps: "https://shop.localhost:8443",
    });
    const other = helpVars(status, { siteServer: "nginx", proxyHttpPort: 80, proxyHttpsPort: 443 });
    expect(other).toMatchObject({
      server: "nginx",
      shop: "http://shop.localhost",
      shopHttps: "https://shop.localhost",
    });
    expect(other.ca).toBe("D:\\zero2dev\\data\\nginx\\certs\\ca.crt");
    // before the daemon has answered
    expect(helpVars(null, null)).toMatchObject({
      data: "data",
      logs: "data\\logs",
      shop: "http://shop.localhost:8080",
    });
  });

  it("offer to install only what is missing", () => {
    const labels = (id: string, have: Runtime[], v = vars) => topicActions(helpTopic(id)!, have, v).map((a) => a.label);
    expect(labels("address", [])).toEqual(["Install Caddy", "New site"]);
    expect(labels("address", [runtime("caddy")])).toEqual(["New site"]);
    expect(labels("address", [runtime("caddy")], helpVars(status, { ...settings, siteServer: "nginx" }))).toEqual([
      "Install nginx",
      "New site",
    ]);
    // any database will do
    expect(labels("database", [runtime("postgres")])).toEqual(["New service"]);
  });

  it("have texts with names and code in them", () => {
    expect(textParts("Press **New site**, then `npm ci`.")).toEqual([
      { text: "Press ", as: "plain" },
      { text: "New site", as: "name" },
      { text: ", then ", as: "plain" },
      { text: "npm ci", as: "code" },
      { text: ".", as: "plain" },
    ]);
  });
});

describe("searchHelp", () => {
  const ids = (q: string) => searchHelp(q).items.map((t) => t.id);

  it.each([
    ["port in use", "port"],
    ["certificate", "certificate"],
    ["80", "no-port"],
    ["share", "share"],
    ["test domain", "test-domain"],
    ["php won't start", "php"],
    ["where are the logs", "where"],
    ["uninstall", "uninstall"],
    ["https", "https"],
    ["Error: listen EADDRINUSE", "port"],
    ["502 bad gateway", "site-down"],
    ["site not working", "site-down"],
    ["exit status 1", "failed"],
    ["npm install", "tasks"],
    ["mysql", "database"],
    ["nginx", "address"],
    ["dark mode", "search"],
    ["php 7", "versions"],
    ["update node", "update-runtime"],
    ["update zero2dev", "update"],
    ["it won't start", "failed"],
    ["I can't find the logs", "where"],
    ["find", "search"],
    ["how do I start", "create"],
    ["upload_max_filesize", "php-settings"],
    ["how do I share my site with a client?", "share"],
    ["node is not recognized as an internal or external command", "wrong-version"],
    ["start with windows", "autostart"],
    ["the daemon is offline", "offline"],
  ])("finds what someone means with: %s", (typed, id) => {
    expect(ids(typed)[0]).toBe(id);
    expect(searchHelp(typed).exact).toBe(true);
  });

  it("ranks a match in the title first, then in the other words, then in the text", () => {
    const found = ids("snapshot");
    expect(found[0]).toBe("undo"); // in its title
    expect(ids("domain").slice(0, 2)).toEqual(["address", "test-domain"]); // what can go wrong comes after it
    expect(ids("domain")).toContain("site-down");
  });

  it("works while typing, with other forms of a word and with a typo", () => {
    expect(ids("cert")[0]).toBe("certificate");
    expect(ids("sharing")[0]).toBe("share");
    expect(ids("ports")[0]).toBe("port");
    expect(ids("certifcate")[0]).toBe("certificate");
    expect(ids("datbase")[0]).toBe("database");
  });

  it("asks nothing yet while only small words are typed", () => {
    expect(telling("how do I")).toEqual([]);
    expect(ids("how do I")).toEqual([]);
    expect(searchHelp("p").items).toEqual([]);
  });

  it("offers the closest when no topic has all of the words, and says so", () => {
    const r = searchHelp("move everything to kubernetes");
    expect(r.exact).toBe(false);
    expect(r.items[0].id).toBe("move");
    expect(searchHelp("kubernetes")).toEqual({ items: [], exact: false });
  });

  it("finds something for every word that is offered to try", () => {
    for (const w of HELP_TRY) expect(ids(w).length, w).toBeGreaterThan(0);
  });

  it("also finds tutorials and the words of the program, but no guesses", () => {
    const tours = (q: string) => searchTitled(TOURS, (t) => `tutorial ${t.summary}`, q).map((t) => t.id);
    expect(tours("database")).toEqual(["database"]);
    expect(tours("tutorial")).toHaveLength(TOURS.length);
    expect(tours("database kubernetes")).toEqual([]);
    const words = (q: string) => searchTitled(HELP_WORDS, () => "", q).map((w) => w.title);
    expect(words("what is a runtime?")).toEqual(["Runtime"]);
    expect(words("php won't start")).toEqual([]);
  });
});

describe("topicsForNow", () => {
  type Now = { services: Service[]; sites: Site[]; runtimes: Runtime[]; hosts: HostsStatus };
  const now = (o: Partial<Now>, crashes = {}) =>
    topicsForNow({ services: [], sites: [], runtimes: [], ...o }, { siteServer: "caddy" }, crashes);
  const caddy = service({ id: "web", kind: "caddy", name: "Caddy", state: "running" });

  it("has nothing to explain when all is well or merely stopped", () => {
    expect(now({})).toEqual([]);
    expect(now({ services: [caddy, service({})], sites: [site({})], runtimes: [runtime("caddy")] })).toEqual([]);
  });

  it("explains a service that failed, the most telling topic first", () => {
    const failed = service({ state: "failed", lastError: "exit status 1" });
    expect(now({ services: [failed] })).toEqual(["failed"]);
    expect(now({ services: [{ ...failed, kind: "php" }] })).toEqual(["php", "failed"]);
    expect(now({ services: [{ ...failed, lastError: "Error: listen EADDRINUSE :::3000" }] })).toEqual([
      "port",
      "failed",
    ]);
    expect(now({ services: [failed] }, { svc_1: { error: "exit status 1" } })).toEqual(["failed", "restart"]);
  });

  it("explains sites that cannot be opened", () => {
    expect(now({ sites: [site({})] })).toEqual(["site-down"]);
    const down = { ...caddy, state: "stopped" as const };
    const up = service({ state: "running" });
    expect(now({ services: [down, up], sites: [site({})], runtimes: [runtime("caddy")] })).toEqual(["site-down"]);
    const other = { services: [caddy], sites: [site({ domain: "shop.test" })], runtimes: [runtime("caddy")] };
    const hosts = {
      supported: true,
      enabled: false,
      wanted: ["shop.test"],
      entries: [] as string[],
      own: [] as string[],
    };
    expect(now({ ...other, hosts: hosts as unknown as HostsStatus })).toEqual(["test-domain"]);
    expect(now({ ...other, hosts: { ...hosts, own: ["shop.test"] } as unknown as HostsStatus })).toEqual([]);
    expect(now(other)).toEqual([]); // the file is not known
  });
});

describe("the details for a bug report", () => {
  const TOKEN = "3f9a".repeat(16);
  const input: BugReportInput = {
    status,
    settings: {
      ...settings,
      trustLocalCA: false,
      downloadProxy: "http://sam:hunter2@proxy.corp:8080",
      hostsEnabled: true,
    },
    runtimes: [
      runtime("node", {
        version: "26.13.1",
        default: true,
        source: "installed",
        binary: "D:\\zero2dev\\bin\\node\\node.exe",
      }),
      runtime("php", { version: "", source: "registered", binary: "C:\\Users\\sam\\php\\php.exe" }),
    ],
    services: [
      service({ id: "web", kind: "caddy", name: "Caddy", state: "running", port: 8080 }),
      service({
        kind: "node",
        name: "Acme portal",
        state: "failed",
        port: 3000,
        cwd: "C:\\Users\\sam\\work\\acme portal",
        env: { API_KEY: "sk-live-1234567890", MODE: "acme-internal", PORT: "3000" },
        lastError: `C:/Users/sam/work/acme portal/server.js: sk-live-1234567890 refused by db.acme.example (${TOKEN}), port 3000`,
      }),
      service({
        kind: "custom",
        name: "Worker",
        command: "C:\\secret tools\\run.exe",
        args: ["--password", "hunter2"],
        state: "stopped",
        lastError: "waits for Acme portal",
      }),
    ],
    sites: [site({ domain: "acme.test", name: "Acme" }), site({ id: "s2", enabled: false, root: "C:\\www\\acme" })],
    browser: "Mozilla/5.0 (Windows NT 10.0)",
  };

  it("say what is installed and how it runs", () => {
    expect(bugReport(input)).toBe(
      [
        "Zero2Dev 0.0.7 on windows amd64",
        "Data folder: next to the program",
        "Browser: Mozilla/5.0 (Windows NT 10.0)",
        "",
        "Runtimes:",
        "- Node.js 26.13.1 (default)",
        "- PHP (version unknown) (registered by path)",
        "",
        "Services:",
        "- Caddy, port 8080, running",
        "- Node.js, port 3000, failed: [project folder]/server.js: [hidden] refused by db.acme.example ([hidden]), port 3000",
        "- Custom command, stopped: waits for [name]",
        "",
        "Sites:",
        "- 2 sites, 1 started",
        "- Site server: Caddy, running",
        "- Ports: 8080 and 8443",
        "- Hosts file: on",
        "- Certificate trusted by Windows: switched off",
        "",
        "Download proxy: set",
      ].join("\n"),
    );
  });

  it("have none of the private things", () => {
    const text = bugReport(input).toLowerCase();
    for (const s of ["sam", "acme portal", "acme.test", "hunter2", "sk-live", "acme-internal", "proxy.corp", TOKEN])
      expect(text).not.toContain(s.toLowerCase());
    expect(text).not.toMatch(/[a-z]:[\\/]/);
  });

  it("never name a site's address on the user's own domain", () => {
    const failing = service({
      kind: "node",
      name: "Web",
      state: "failed",
      lastError:
        'Blocked request. "Shop.Example.com" is not allowed; see shop.example.com:443 and api.shop.example.com',
    });
    const text = bugReport({
      ...input,
      services: [failing],
      sites: [site({ publicHostname: "shop.example.com" }), site({ id: "s2", publicHostname: "api.shop.example.com" })],
    });
    expect(text.toLowerCase()).not.toContain("example.com");
    expect(text).toContain('Blocked request. "[name]" is not allowed; see [name]:443 and [name]');
  });

  it("work before anything is known", () => {
    const text = bugReport({ status: null, settings: null, services: [], runtimes: [], sites: [] });
    expect(text).toContain("Zero2Dev (version unknown)");
    expect(text).toContain("- Site server: Caddy, not installed");
  });

  it("leave out folders, passwords and keys wherever they are in an error", () => {
    const clean = (s: string) => withoutPrivate(s, [["C:\\work\\my shop", "[project folder]"]]);
    expect(clean("open C:\\WORK\\my shop\\.env: denied")).toBe("open [project folder]\\.env: denied");
    expect(clean("chdir C:\\work\\my shop: not found")).toBe("chdir [project folder]: not found");
    expect(clean("chdir C:\\work\\my shop2: not found")).toBe("chdir [path]: not found");
    // the name of the program helps, its folder does not
    expect(clean('exec: "D:\\Tools 2\\php 8\\php.exe": file does not exist')).toBe(
      'exec: "[path]\\php.exe": file does not exist',
    );
    expect(clean("read \\\\nas\\clients\\acme\\a.sql failed")).toBe("read [path] failed");
    expect(clean("cannot open /home/sam/acme/app.js")).toBe("cannot open [path]");
    expect(clean("dial mysql://root:pa55@127.0.0.1:3306/shop")).toBe("dial mysql://[hidden]@127.0.0.1:3306/shop");
    expect(clean("DB_PASSWORD=pa55 is wrong")).toBe("DB_PASSWORD=[hidden] is wrong");
    expect(clean('{"access_token": "abc def"}')).toBe('{"access_token": [hidden]}');
    expect(clean("run --token abc123 --port 3000")).toBe("run --token [hidden] --port 3000");
    expect(clean("APP_KEY=base64:xyz= is not valid")).toBe("APP_KEY=[hidden] is not valid");
    expect(clean("mail to jo@acme.example bounced")).toBe("mail to [hidden] bounced");
    // and nothing else
    expect(clean("GET http://127.0.0.1:3000/health: 503")).toBe("GET http://127.0.0.1:3000/health: 503");
    expect(clean("port 3000 is already in use (held by Node.js, process 4321)")).toBe(
      "port 3000 is already in use (held by Node.js, process 4321)",
    );
    expect(clean("application/json is not text/html")).toBe("application/json is not text/html");
  });
});
