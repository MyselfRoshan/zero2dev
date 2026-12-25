// The Help page: its questions and answers as data, the search over them, and the text for a bug report.
// No stores and nothing of the browser here, so all of it is tested. ui/HelpAnswer.svelte shows an answer.
//
// In a text, **New site** is a name on the screen, `npm install` is code, and {data} is filled in with what
// holds on this PC (helpVars). help.test.ts checks that the names on the screen exist.
import { kindLabel } from "./catalog";
import { caRootPath, joinPath } from "./installer";
import { cmdActivateLine, psActivateLine } from "./shims";
import { isSiteServerService, lacksHostsLine, nginxCaPath, serverLabel, siteServer } from "./sites";
import {
  SERVICE_KINDS,
  type HostsStatus,
  type Runtime,
  type Service,
  type ServiceCrashedEvent,
  type Settings,
  type Site,
  type Status,
} from "./types";
import { isActive, serviceKindLabel } from "./ux";

export type HelpGroupId = "start" | "trouble" | "address" | "daily" | "pc";

export interface HelpAction {
  label: string;
  /** Where the button goes: a page of the dashboard, or a website. Without one it opens the search (Ctrl+K). */
  href?: string;
  /** Offered only while none of these runtimes is installed. */
  missing?: string[];
}

/** A line to copy, with what it is for. */
export interface HelpLine {
  label: string;
  text: string;
}

export interface HelpTopic {
  /** Part of links (#/help?topic=port): do not rename. */
  id: string;
  group: HelpGroupId;
  /** The task or the question, in the words of the person who has it. */
  title: string;
  /** Other words people look for it with; never shown. */
  words: string;
  /** The answer in a sentence or two, before the steps. */
  answer?: string;
  /** What to do, in order. */
  steps?: string[];
  /** Something to weigh before doing it. */
  warn?: string;
  lines?: HelpLine[];
  /** Where to type the lines. */
  linesIn?: string;
  notes?: string[];
  actions?: HelpAction[];
  /** The tutorial that shows it on the page itself (lib/tours.ts). */
  tour?: string;
  /** Other topics that help, by id. */
  see?: string[];
}

export const HELP_GROUPS: { id: HelpGroupId; title: string }[] = [
  { id: "start", title: "Get something running" },
  { id: "trouble", title: "Something does not work" },
  { id: "address", title: "Addresses and HTTPS" },
  { id: "daily", title: "Everyday work" },
  { id: "pc", title: "Zero2Dev on this PC" },
];

export const ISSUES_URL = "https://github.com/MyselfRoshan/zero2dev/issues";
const RELEASES_URL = "https://github.com/MyselfRoshan/zero2dev/releases";
const ADDRESSES = { label: "Address settings", href: "#/sites?addresses" };
const HTTPS_SETTINGS = { label: "HTTPS settings", href: "#/sites?server" };
const SERVICES = { label: "Services", href: "#/services" };
const SITES = { label: "Sites", href: "#/sites" };
const ENVIRONMENT = { label: "Environment", href: "#/environment" };
const SETTINGS = { label: "Settings", href: "#/settings" };
const NEW_SERVICE = { label: "New service", href: "#/services/new" };

export const HELP_TOPICS: HelpTopic[] = [
  // ---- get something running ----
  {
    id: "run",
    group: "start",
    title: "Run a project I already have",
    words:
      "start app existing folder add service node php python go java rust laravel wordpress next vite express django localhost serve first begin",
    steps: [
      "Open **New service** and choose the project's folder. Zero2Dev looks inside and fills in the type, the name and the port.",
      "Read **What will run**, the exact command, and press **Create service**.",
      "If the project needs its packages first, press **Run** next to `npm install`, `composer install` or the like, under **Run a task**.",
      "Press **Start**. Once it runs, **Open in the browser** shows it.",
    ],
    notes: [
      "The program it runs on, such as Node.js or PHP, has to be installed once. The form says so when it is missing, with a link.",
    ],
    actions: [NEW_SERVICE],
    tour: "service",
    see: ["address", "database"],
  },
  {
    id: "create",
    group: "start",
    title: "Start something new from a framework",
    words:
      "new project create template scaffold laravel symfony wordpress next.js nextjs vite react vue svelte astro express nestjs django fastapi flask gin fiber axum spring boot html",
    steps: [
      "Choose a language and a framework. Each card says what it needs.",
      "Give it a name and the folder to create it in.",
      "Read **What will happen**: what is installed first, the steps, and what is created. A problem, such as a folder that exists already, is named there.",
      "Press **Create project**, and **Start the project** when it is ready.",
    ],
    notes: ["You can leave the page while it works. A message tells you when it is ready."],
    actions: [{ label: "Choose a framework", href: "#/create" }],
    tour: "create",
  },
  {
    id: "clone",
    group: "start",
    title: "Set up a repository I cloned",
    words: "git clone github zero2dev.json import export team colleague project file pull share",
    steps: [
      "Does it have a `zero2dev.json`? Open **Import project**, choose the folder and press **Check**. That changes nothing: you see what would be installed and created.",
      "Press **Import**, then **Start the project**.",
      "Set its passwords and keys again, in its `.env` or in the service's variables. The file never holds any.",
    ],
    notes: [
      "Without that file, add the folder as a service.",
      "To make the file for others, press **Export** on your project and keep it with the code.",
    ],
    actions: [{ label: "Import a project", href: "#/projects/import" }],
    see: ["run", "env"],
  },
  {
    id: "database",
    group: "start",
    title: "Add a database and connect to it",
    words:
      "mysql mariadb postgres postgresql redis sql db connection url host user root password import export dump backup heidisql dbeaver phpmyadmin reset",
    steps: [
      "Install MariaDB, MySQL, PostgreSQL or Redis on the **Runtimes** page.",
      "Open **New service**, choose the database, press **Create service** and then **Start**.",
      "Its page shows the host, the port, the user and a URL to copy under **Connection**. There is no password until you set one.",
      "To give it to your app, stop the app, press **Edit**, open **Advanced** and choose it under **Database**. The app then gets `DATABASE_URL`, `DB_HOST` and the like, and the database starts first.",
    ],
    notes: [
      "The database's page also has **Create user**, **Import a dump** and **Export** (not for Redis).",
      "Only this PC can connect. Deleting the service keeps the database files.",
    ],
    actions: [
      {
        label: "Install a database",
        href: "#/runtimes?filter=databases",
        missing: ["mariadb", "mysql", "postgres", "redis"],
      },
      NEW_SERVICE,
    ],
    tour: "database",
  },

  // ---- something does not work ----
  {
    id: "failed",
    group: "trouble",
    title: "A service does not start or stays failed",
    words:
      "crash crashed exit exited code status stopped red starting wait waits dependency loop postgres administrator",
    steps: [
      "Open the service's page. The red line says what went wrong, and **Live output** has what the program wrote. **Errors** leaves only its error lines.",
      "Look at the usual causes: the project's folder was moved, its packages are not installed, or the program it runs on is missing.",
      "If it waits for another service, that one failed first. Fix and start that one.",
      "Press **Start** again.",
    ],
    notes: ["PostgreSQL does not start from an administrator account: run Zero2Dev without administrator rights."],
    actions: [SERVICES, { label: "Logs", href: "#/logs" }],
    see: ["port", "tasks", "restart"],
  },
  {
    id: "port",
    group: "trouble",
    title: "A port is already in use",
    words:
      "eaddrinuse address busy taken occupied conflict listen process pid kill change 3000 5173 8000 8080 3306 held holds another program",
    steps: [
      "Read the message: it names the program that holds the port and its process number, such as `held by Node.js, process 4321`.",
      "Close that program, or press **Edit** on your service and give it another **Port**.",
      "The ports of your sites are not set there but in **Address settings** on the Sites page.",
    ],
    linesIn: "If the message names no program, ask Windows in a Command Prompt:",
    lines: [
      { label: "Which process holds port 3000?", text: "netstat -ano | findstr :3000" },
      { label: "Which program is process 4321?", text: 'tasklist /fi "pid eq 4321"' },
    ],
    actions: [SERVICES, ADDRESSES],
    see: ["no-port"],
  },
  {
    id: "site-down",
    group: "trouble",
    title: "A site does not open",
    words:
      "404 502 503 bad gateway refused reach reachable unreachable blank page cannot caddy nginx stopped err_connection_refused server not found dns nxdomain link localhost",
    steps: [
      "Read the **Status** in its row on the Sites page. It names what is in the way, with a **Start** button where that helps.",
      "A yellow line above the list means that {server} is missing or stopped, so that no site opens. The button in it fixes that.",
      "Click the address in the row instead of typing it: the port number at its end is easily forgotten.",
      "A domain that does not end in `.localhost` also needs the Windows hosts file.",
    ],
    actions: [SITES],
    see: ["test-domain", "certificate"],
  },
  {
    id: "certificate",
    group: "trouble",
    title: "The browser warns about the certificate",
    words:
      "https ssl tls secure not private privacy untrusted trust invalid err_cert_authority_invalid ca root padlock warning",
    answer:
      "Zero2Dev made the certificate on this PC, so browsers do not know it. It is your own site: you can click through the warning, or end it for good.",
    steps: [
      "On the Sites page open **Address settings**, then **Advanced: site server and HTTPS**.",
      "Switch on **Let Caddy trust its local certificate authority** and press **Save**. Windows may ask you to confirm.",
    ],
    linesIn:
      "With nginx, or to do it by hand, import this file into the Trusted Root Certification Authorities of Windows:",
    lines: [{ label: "The certificate of {server}", text: "{ca}" }],
    actions: [HTTPS_SETTINGS],
  },
  {
    id: "download",
    group: "trouble",
    title: "A download or an install fails",
    words: "runtime timeout slow blocked checksum antivirus unpack extract proxy firewall retry import file offline",
    steps: [
      "The reason is on the **Runtimes** page, under the row, with the step that failed. **Show installer log** has the rest.",
      "On a company network, fill in the **Download proxy** in Settings and press **Try again**.",
      "Or get the file with your browser and press **Import file** there. Zero2Dev checks it like a download.",
      "If it failed while unpacking, the antivirus may still be reading the new files. Wait a moment, then try again.",
    ],
    actions: [{ label: "Runtimes", href: "#/runtimes" }, SETTINGS],
    see: ["proxy"],
  },
  {
    id: "php",
    group: "trouble",
    title: "PHP will not start",
    words: "vcruntime140.dll msvcp visual c++ redistributable library dll missing php.exe laravel wordpress",
    steps: [
      "PHP for Windows needs the Microsoft Visual C++ Redistributable (x64). Install it from Microsoft.",
      "Start the service again. If it still fails, the red line on its page says why.",
    ],
    actions: [
      {
        label: "Get it from Microsoft",
        href: "https://learn.microsoft.com/cpp/windows/latest-supported-vc-redist",
      },
    ],
    see: ["failed"],
  },
  {
    id: "wrong-version",
    group: "trouble",
    title: "node is the wrong version in my terminal",
    words: "path npm npx php python go java command not found recognized recognised internal external old which where",
    answer: "What you install here is not on the Windows PATH by itself, so a terminal finds another one, or none.",
    steps: [
      "For one project, press **Open terminal** on its service's page. It has the versions that service uses.",
      "For one window, run the line under **In one terminal, once** on the Environment page.",
      "For every new terminal, switch on **Default versions** on the same page and apply it. Terminals that are open keep what they had.",
    ],
    lines: [{ label: "Which one does my terminal run? The first in this list:", text: "where.exe node" }],
    notes: [
      "Is that one in `C:\\Program Files`? Then it was installed for all users, and Windows looks there first. Uninstall it, or use the first or the second way.",
    ],
    actions: [ENVIRONMENT],
    see: ["terminal", "versions"],
  },
  {
    id: "closed",
    group: "trouble",
    title: "I closed the browser. Is it still running?",
    words:
      "tray notification area icon clock taskbar background quit exit stop reopen dashboard come back where did it go tab window",
    answer: "Yes. Zero2Dev and your services keep running without the browser.",
    steps: [
      "To come back, click the Zero2Dev icon next to the clock or on the taskbar, or start `zero2dev.exe` again.",
      "To stop your services only, right-click the icon and choose **Stop all services**.",
      "To quit, right-click it and choose **Quit Zero2Dev**, or use the power button at the bottom left. Your services are stopped cleanly first.",
    ],
  },
  {
    id: "offline",
    group: "trouble",
    title: "The page says that the daemon is offline",
    words: "connection lost disconnected reconnect unreachable refused connected connecting out of date",
    answer: "The daemon is Zero2Dev itself, the program behind this page. It was quit, or it stopped.",
    steps: ["Start `zero2dev.exe` again.", "Press **Retry** in the red line at the top of this page."],
    lines: [{ label: "What happened is in this file:", text: "{daemonLog}" }],
  },
  {
    id: "token",
    group: "trouble",
    title: "The page asks for a token",
    words: "access unauthorized 401 password login sign in rejected another browser first run link key",
    answer: "The token is the password of this dashboard. Each browser needs it once.",
    steps: [
      "Click the Zero2Dev icon next to the clock or on the taskbar. It opens a link that has the token in it.",
      "Or paste the token: **Copy access token** in Settings copies it in a browser that still works, and it is in the file below.",
    ],
    lines: [{ label: "Token file", text: "{token}" }],
    notes: ["Keep it to yourself. Whoever has the token can start programs on this PC through Zero2Dev."],
  },

  // ---- addresses and HTTPS ----
  {
    id: "address",
    group: "address",
    title: "Give it an address like shop.localhost",
    words:
      "domain site url local localhost caddy nginx web server vhost virtual host hostname reverse proxy port number name",
    steps: [
      "Install **{server}** on the Runtimes page if you have not. It serves your sites.",
      "On the Sites page press **New site**. Give it a name and choose the service, the port or the folder it points to.",
      "Press **Create site**. If {server} is stopped, start it with the button above the list.",
      "Click the address in the row, such as `{shop}`.",
    ],
    notes: [
      "An address that ends in `.localhost` needs no other setup.",
      "Caddy or nginx can serve your sites. **Address settings** has the choice, under **Advanced: site server and HTTPS**.",
    ],
    actions: [
      { label: "Install {server}", href: "#/runtimes?find={server}", missing: ["{serverKind}"] },
      { label: "New site", href: "#/sites?new" },
    ],
    tour: "site",
    see: ["test-domain", "no-port"],
  },
  {
    id: "test-domain",
    group: "address",
    title: "Use an address like shop.test",
    words: "hosts file domain custom ending suffix tld dev local com lan administrator prompt dns etc",
    answer:
      "An address that does not end in `.localhost` needs a line in the Windows hosts file. Zero2Dev can keep those lines for you.",
    steps: [
      "On the Sites page press **New site**, type the name and choose the ending, such as `.test`.",
      "Press **Add the line** in its row and then **Turn on**, under **Domains outside .localhost**. Windows asks once for administrator rights, to let you change that one file.",
      "From then on the lines follow your sites. **Turn off and undo** takes them out again.",
    ],
    notes: [
      "Browsers open `.dev`, `.app` and `.page` only over HTTPS: switch it on for such a site.",
      "Firefox can skip the hosts file when its DNS over HTTPS is set to maximum protection.",
    ],
    actions: [
      { label: "Address settings", href: "#/sites?hosts" },
      { label: "New site", href: "#/sites?new" },
    ],
  },
  {
    id: "no-port",
    group: "address",
    title: "Leave the port number out of the address",
    words:
      "80 443 8080 8443 without port iis apache skype world wide web publishing w3svc winnat hyper-v docker reserved http standard",
    answer:
      "On ports 80 and 443 a site opens at `http://shop.localhost`. That needs no administrator rights, but both ports have to be free.",
    steps: [
      "On the Sites page open **Address settings** and choose **Without a port number**. Zero2Dev checks both ports.",
      "If a program holds one, it is named there with what to do. Free the port and press **Check again**.",
      "Press **Save**.",
    ],
    linesIn: "To free a port from the two usual holders, in a Command Prompt started as administrator:",
    lines: [
      { label: "IIS, the web server of Windows", text: "net stop w3svc" },
      { label: "Windows itself, for Hyper-V or Docker", text: "net stop winnat && net start winnat" },
    ],
    actions: [ADDRESSES],
  },
  {
    id: "https",
    group: "address",
    title: "Use HTTPS without a warning",
    words: "ssl tls certificate secure padlock lock trust dev app",
    steps: [
      "On the Sites page press **Edit** in the site's row and switch **HTTPS** on.",
      "Open **Address settings**, then **Advanced: site server and HTTPS**, and switch on **Let Caddy trust its local certificate authority**.",
      "Press **Save**. This adds Caddy's certificate to Windows, which may ask you to confirm.",
    ],
    notes: ["The site then opens at an address such as `{shopHttps}`."],
    actions: [HTTPS_SETTINGS, SITES],
    see: ["certificate"],
  },
  {
    id: "share",
    group: "address",
    title: "Share a site with someone for a few hours",
    words:
      "public internet tunnel cloudflare cloudflared trycloudflare ngrok expose client webhook outside remote link demo phone show",
    warn: "Anyone who has the address can open the site and everything behind it: pages, files, an admin area, an API. Share only what you are happy to show.",
    steps: [
      "Install **cloudflared** on the Runtimes page, under Tools. It makes the connection and needs no account.",
      "With the site started and {server} running, press **Share** in the site's row. Choose 1, 4 or 8 hours and press **Start sharing**.",
      "After a few seconds the public address appears. Press **Copy link** and send it.",
      "**Stop sharing** ends it at once. It also ends when the time is up, when you stop the site and when Zero2Dev quits.",
    ],
    notes: [
      "The address is a different one every time.",
      "If this PC cannot open it for minutes, your network does not know the address. Try a phone on mobile data.",
    ],
    actions: [{ label: "Install cloudflared", href: "#/runtimes?find=cloudflared", missing: ["cloudflared"] }, SITES],
    see: ["own-domain"],
  },
  {
    id: "own-domain",
    group: "address",
    title: "Use a name I own, like shop.example.com",
    words:
      "own custom domain name permanent fixed address public hostname subdomain cloudflare cloudflared tunnel token api token automatic dns record cname internet share online publish trycloudflare",
    answer:
      "With your domain on Cloudflare, a site can have a fixed address such as `https://shop.example.com`. A temporary `trycloudflare.com` address cannot have a name you choose.",
    warn: "Anyone who knows the address can open the site and everything behind it: pages, files, an admin area, an API.",
    steps: [
      "Install **cloudflared** on the Runtimes page. Your domain has to be on Cloudflare.",
      "In Cloudflare, make an API token with the permissions `Account > Cloudflare Tunnel > Edit`, `Zone > DNS > Edit` and `Zone > Zone > Read`. Limit it to your one domain.",
      "On the Sites page open **Address settings**. Under **Your domain (Cloudflare)**, choose **Automatic**, paste the token and press **Save API token**.",
      "Press **Share** in the site's row, choose **My domain**, type a subdomain, choose your domain and press **Save**.",
      "Zero2Dev makes the tunnel and the DNS record and connects. With the site started, the second address in its row opens it.",
    ],
    notes: [
      "Prefer to do the Cloudflare side yourself? Choose **Tunnel token** there and paste the token of a tunnel you made just for Zero2Dev. **Share** then shows what to enter in Cloudflare.",
      "A tunnel token also running somewhere else, such as `cloudflared tunnel run` in a Command Prompt, gets part of your visitors. Close that program.",
      "Cloudflare's free certificate covers one level, such as `shop.example.com`. A deeper name needs a paid certificate.",
      "Switch on **Start with Zero2Dev** to have the address back after a restart.",
    ],
    actions: [
      { label: "Install cloudflared", href: "#/runtimes?find=cloudflared", missing: ["cloudflared"] },
      { label: "Make an API token", href: "https://dash.cloudflare.com/profile/api-tokens" },
      { label: "Your domain settings", href: "#/sites?domain" },
      SITES,
    ],
    see: ["share"],
  },

  // ---- everyday work ----
  {
    id: "search",
    group: "daily",
    title: "Find anything with Ctrl+K",
    words:
      "keyboard shortcut shortcuts hotkey keys command palette quick jump go to search dark light mode theme colour color",
    steps: [
      "Press Ctrl+K on any page.",
      "Type what you want: a service, a page, or something to do, such as `stop shop`, `logs` or `dark`.",
      "The arrow keys move, Enter does it and Esc closes.",
    ],
    actions: [{ label: "Open the search" }],
  },
  {
    id: "order",
    group: "daily",
    title: "Start several things in the right order",
    words: "project group stack together all depends dependency database first after stop",
    steps: [
      "Make a project: tick its services and its sites, and put the services in order under **Start order**.",
      "If an app needs a database or another service, choose it in the app's form, under **Advanced**: **Database** or **Starts after**. The app then always waits for it.",
      "**Start** on the project brings everything up in that order and starts its sites. **Stop** does the reverse.",
    ],
    actions: [{ label: "New project", href: "#/projects/new" }],
  },
  {
    id: "restart",
    group: "daily",
    title: "Start a service again when it crashes",
    words: "restart automatic automatically keep alive attempts give up exits by itself watch reload save file",
    steps: [
      "Stop the service, press **Edit** and open **Advanced**.",
      "Switch on **Restart if it crashes** and choose after how many attempts it gives up.",
      "Press **Save changes** and start it.",
    ],
    notes: [
      "The waits in between grow from 1 second to at most 60. A service that you stop yourself is never started again.",
      "To restart a Node.js app when you save a file, switch on **Restart when a file changes** in its form.",
    ],
    actions: [SERVICES],
  },
  {
    id: "undo",
    group: "daily",
    title: "Undo a risky change with a snapshot",
    words: "restore rollback revert back backup copy clone database upgrade broke broken mistake",
    steps: [
      "Before the change, open **Snapshots** on the project and press **Take snapshot**. It can stop the services for that and start them again.",
      "To go back, press **Restore**. It shows first what changes.",
      "**Clone** makes a second project from a snapshot, to try something without touching the first.",
    ],
    notes: [
      "A snapshot keeps settings, versions, sites and database data. It does not keep your code.",
      "Zero2Dev offers one before a dump is imported, a database is reset or a default version changes.",
    ],
    actions: [{ label: "Projects", href: "#/projects" }],
  },
  {
    id: "versions",
    group: "daily",
    title: "Use several versions side by side",
    words: "version php 7 8 node 18 20 22 24 old legacy default switch multiple nvm downgrade runtime project",
    steps: [
      "On the Runtimes page press **Manage**, choose another version and press **Install**. The ones you have stay.",
      "Choose the version of one service in its form, under **Version**.",
      "**Make default** changes the version of every service that did not choose one.",
    ],
    notes: ["A version cannot be removed while a service has chosen it."],
    actions: [{ label: "Runtimes", href: "#/runtimes" }],
    tour: "runtime",
  },
  {
    id: "update-runtime",
    group: "daily",
    title: "Update Node.js, PHP or another program",
    words: "upgrade new newer version patch security runtime latest check old outdated remove default",
    steps: [
      "On the Runtimes page press **Check for new versions**. A row that has a newer version shows it as **Update to**.",
      "Press that button. The new version is installed beside the old one, and nothing is switched by itself.",
      "The row then says what is left: use the new version from now on, restart what still runs the old one, and remove the old one.",
    ],
    notes: ["PHP 8.4 is not an update of PHP 8.3 but another line. Choose it from the list under **Manage**."],
    actions: [{ label: "Runtimes", href: "#/runtimes" }],
    see: ["versions", "undo"],
  },
  {
    id: "terminal",
    group: "daily",
    title: "Use node, php or go in my own terminal",
    words:
      "path environment variable command line cli cmd powershell console shims java_home goroot gobin npm composer python cargo",
    steps: [
      "For one project, press **Open terminal** on its service's page. It has the versions and the variables of that service.",
      "For one window, run the line below that fits it.",
      "For every new terminal, press **Use the default versions everywhere** on the Environment page and apply it.",
    ],
    lines: [
      { label: "Command Prompt", text: "{cmdLine}" },
      { label: "PowerShell", text: "{psLine}" },
    ],
    notes: [
      "If PowerShell blocks its line, run `Set-ExecutionPolicy -Scope Process Bypass` first.",
      "Windows is changed only when you apply, and **Remove everything** takes it back.",
    ],
    actions: [ENVIRONMENT],
    see: ["wrong-version"],
  },
  {
    id: "tasks",
    group: "daily",
    title: "Run npm install, composer or a migration",
    words:
      "task packages dependencies node_modules vendor artisan migrate pip requirements mod build test script command module not found yarn pnpm",
    steps: [
      "Open the service's page. **Run a task** lists what fits the project, such as `npm install` or `composer install`, and the scripts of its `package.json`.",
      "Press **Run**. What it prints appears under **Live output**.",
      "For anything else, open **Run your own command** and type the program and its arguments.",
    ],
    notes: ["A task uses the versions and the variables of the service, which can keep running meanwhile."],
    actions: [SERVICES],
  },
  {
    id: "env",
    group: "daily",
    title: "Set variables or use a .env file",
    words: "environment variable dotenv secret key config app_key node_env database_url",
    steps: [
      "Stop the service, press **Edit** and open **Advanced**.",
      "Type the name of the file under **.env file**, or add single values under **Environment variables**.",
      "Press **Save changes** and start it.",
    ],
    notes: ["Your own values win over the file, and the port of the form (`PORT`) wins over both."],
    actions: [SERVICES],
  },
  {
    id: "php-settings",
    group: "daily",
    title: "Change PHP settings or add an extension",
    words:
      "php.ini ini xdebug memory_limit upload_max_filesize post_max_size max_execution_time display_errors timezone gd intl mbstring curl debug limit size",
    steps: [
      "Stop the PHP service and press **Edit**.",
      "Its settings have the **Extensions**, a button for Xdebug and the memory limit. The largest upload and the rest are under **More settings**.",
      "Press **Save changes** and start it.",
    ],
    notes: [
      "Whatever is not there goes into **More php.ini lines**. Zero2Dev writes the `php.ini` of the service at every start, so do not edit that file itself.",
    ],
    actions: [SERVICES],
  },
  {
    id: "editor",
    group: "daily",
    title: "Open a project in VS Code",
    words: "editor ide vscode vscodium notepad++ code folder",
    steps: [
      "Install VS Code, VSCodium or Notepad++ on the Runtimes page.",
      "Open the service's page and press **Open in VS Code**, or the button of the editor you installed.",
    ],
    notes: ["Its settings and extensions are kept in the data folder, apart from an editor you installed yourself."],
    actions: [
      {
        label: "Install VS Code",
        href: "#/runtimes?find=VS%20Code",
        missing: ["vscode", "vscodium", "notepadpp"],
      },
      SERVICES,
    ],
    tour: "editor",
  },
  {
    id: "mail",
    group: "daily",
    title: "Catch the e-mails my app sends",
    words: "mailpit smtp mail email inbox test send",
    steps: [
      "Install **Mailpit** on the Runtimes page, then add and start a service of that type.",
      "Its page has the lines for your app's `.env` under **Sending mail**. Copy them into your project.",
      "Open the inbox there and read what your app sent. No real mailbox gets it.",
    ],
    actions: [{ label: "Install Mailpit", href: "#/runtimes?find=Mailpit", missing: ["mailpit"] }, NEW_SERVICE],
  },

  // ---- Zero2Dev on this PC ----
  {
    id: "where",
    group: "pc",
    title: "Where are the logs and my data?",
    words: "folder path location file files disk log settings databases state token bin open",
    answer: "In the data folder. Right-click the Zero2Dev icon next to the clock and choose **Open data folder**.",
    lines: [
      { label: "Data folder", text: "{data}" },
      { label: "Logs", text: "{logs}" },
    ],
    notes: [
      "There is a log for each service, `installer.log` for installs and `zero2dev.log` for Zero2Dev itself.",
      "The page of a database names the folder its files are in.",
      "Installed programs are in the `bin` folder next to `zero2dev.exe`.",
    ],
    actions: [{ label: "Logs", href: "#/logs" }],
  },
  {
    id: "take-over",
    group: "pc",
    title: "Bring in what I already use on this PC",
    words:
      "import migrate move copy settings extensions vscode xampp laragon wamp existing installed detect register adopt heidisql dbeaver notepad++ composer npm cache database",
    steps: [
      "For programs such as PHP or Node.js, press **Detect on this PC** on the Runtimes page, then **Register**. Zero2Dev uses them where they are.",
      "For settings and data, open **Import from this PC**. It lists what it found, such as VS Code's extensions, database tools and caches. It can also copy databases from a server you name.",
      "Choose what to bring in, **Copy** or **Move**, and press **Review**. Nothing happens before you confirm.",
    ],
    notes: ["**History** on that page takes an import back."],
    actions: [
      { label: "Import from this PC", href: "#/migrate" },
      { label: "Runtimes", href: "#/runtimes" },
    ],
  },
  {
    id: "move",
    group: "pc",
    title: "Move Zero2Dev or back it up",
    words: "backup copy usb stick drive disk new pc computer other portable transfer folder",
    steps: [
      "If you turned something on under Environment, press **Remove everything** there first. Windows would keep looking in the old place.",
      "Quit Zero2Dev.",
      "Copy the whole folder: `zero2dev.exe`, `bin` and `data`. Start it in the new place.",
    ],
    notes: [
      "For a backup, `data` is enough: what is in `bin` can be installed again.",
      "The folders of your projects are not in it.",
    ],
    actions: [ENVIRONMENT],
    see: ["where"],
  },
  {
    id: "proxy",
    group: "pc",
    title: "Use it on a company network",
    words: "proxy firewall corporate blocked download offline vpn http_proxy network internet",
    steps: [
      "In Settings fill in the **Download proxy**, such as `http://proxy.company.com:8080`, and press **Save settings**. Zero2Dev does not read the proxy setting of Windows.",
      "If downloads stay blocked, get the file with your browser. **Import file** is on the Runtimes page, beside the version list of each row.",
    ],
    actions: [SETTINGS],
    see: ["download"],
  },
  {
    id: "autostart",
    group: "pc",
    title: "Start it together with Windows",
    words: "autostart boot login startup automatic automatically open sign in",
    steps: [
      "Press Win+R, type `shell:startup` and press Enter. Put a shortcut to `zero2dev.exe` in the folder that opens.",
      "In the form of each service that should run, switch on **Start automatically when Zero2Dev starts**.",
      "If the browser should not open each time, switch off **Open this dashboard when Zero2Dev starts** in Settings.",
    ],
    actions: [SETTINGS],
  },
  {
    id: "update",
    group: "pc",
    title: "Update Zero2Dev",
    words: "upgrade new version release download latest",
    answer: "You have version {version}. Zero2Dev does not update itself.",
    steps: [
      "Download the new version from GitHub.",
      "Quit Zero2Dev and put the new `zero2dev.exe` in the place of the old one. Leave `bin` and `data` as they are.",
      "Start it. Your services, sites and databases are still there.",
    ],
    notes: [
      "Windows may warn about the file, because it is not signed. The release has a checksum file to compare it with.",
    ],
    actions: [{ label: "Releases on GitHub", href: RELEASES_URL }],
  },
  {
    id: "uninstall",
    group: "pc",
    title: "Remove Zero2Dev",
    words: "uninstall delete clean remove reset start over wipe",
    answer: "There is no installer: Zero2Dev is one folder, so Windows does not list it.",
    steps: [
      "Take back what you turned on in Windows: **Remove everything** on the Environment page, and **Turn off and undo** in **Address settings** on the Sites page.",
      "Export the databases you want to keep. Their files are in the data folder.",
      "Quit Zero2Dev and delete its folder.",
    ],
    notes: [
      "If you let Windows trust Caddy's certificate, run `certmgr.msc` and delete Caddy Local Authority under Trusted Root Certification Authorities.",
      "To start over instead, delete only the `data` folder while Zero2Dev is not running.",
    ],
    actions: [ENVIRONMENT, ADDRESSES],
    see: ["where"],
  },
];

/** The words of the program, one line each. */
export const HELP_WORDS: { title: string; text: string; href: string }[] = [
  {
    title: "Runtime",
    text: "A program your apps run on, such as Node.js, PHP or MariaDB. Several versions can be installed side by side.",
    href: "#/runtimes",
  },
  { title: "Service", text: "An app or a database that Zero2Dev starts, watches and stops.", href: "#/services" },
  {
    title: "Site",
    text: "A local address, such as shop.localhost, that leads to a service, a port or a folder.",
    href: "#/sites",
  },
  {
    title: "Site server",
    text: "Caddy or nginx, the program that answers for your sites.",
    href: "#/sites?server",
  },
  {
    title: "Project",
    text: "Services and sites that belong together. One button starts or stops them all.",
    href: "#/projects",
  },
  {
    title: "Snapshot",
    text: "A saved copy of a project's settings, versions, sites and database data, to go back to.",
    href: "#/help?topic=undo",
  },
];

export const helpTopic = (id: string): HelpTopic | undefined => HELP_TOPICS.find((t) => t.id === id);

/** The link that opens a topic, also from other pages and from the search (Ctrl+K). */
export const helpHref = (id: string): string => `#/help?topic=${id}`;

// ---- what holds on this PC ----

/** What {data}, {server} and the like in the texts stand for. */
export function helpVars(
  status: Pick<Status, "homeDir" | "version"> | null | undefined,
  settings: Pick<Settings, "siteServer" | "proxyHttpPort" | "proxyHttpsPort"> | null | undefined,
): Record<string, string> {
  const at = status?.homeDir || "data\\"; // joinPath reads the separator off the folder
  const server = siteServer(settings);
  const port = (n: number | undefined, usual: number, def: number) => ((n ?? def) === usual ? "" : `:${n ?? def}`);
  return {
    data: status?.homeDir || "data",
    logs: joinPath(at, "logs"),
    daemonLog: joinPath(at, "logs", "zero2dev.log"),
    token: joinPath(at, "token"),
    ca: server === "nginx" ? nginxCaPath(at) : caRootPath(at),
    cmdLine: cmdActivateLine(at),
    psLine: psActivateLine(at),
    server: serverLabel(server),
    serverKind: server,
    shop: `http://shop.localhost${port(settings?.proxyHttpPort, 80, 8080)}`,
    shopHttps: `https://shop.localhost${port(settings?.proxyHttpsPort, 443, 8443)}`,
    version: status?.version ?? "",
  };
}

export const fill = (text: string, vars: Record<string, string>): string =>
  text.replace(/\{(\w+)\}/g, (all, key: string) => vars[key] ?? all);

/** A text cut into its parts: plain, a name on the screen (**bold**) or code (`backticks`). */
export function textParts(text: string): { text: string; as: "plain" | "name" | "code" }[] {
  return text
    .split(/(\*\*[^*]+\*\*|`[^`]+`)/)
    .filter(Boolean)
    .map((s) =>
      s.startsWith("**")
        ? { text: s.slice(2, -2), as: "name" }
        : s.startsWith("`")
          ? { text: s.slice(1, -1), as: "code" }
          : { text: s, as: "plain" },
    );
}

/** A path or a command cut where a line may break: after each slash. */
export const breakable = (text: string): string[] => text.split(/(?<=[\\/])/);

/** The buttons of a topic: installing something is offered only while it is missing. */
export function topicActions(
  t: HelpTopic,
  runtimes: Pick<Runtime, "kind">[],
  vars: Record<string, string>,
): HelpAction[] {
  return (t.actions ?? [])
    .filter((a) => !a.missing?.some((k) => runtimes.some((r) => r.kind === fill(k, vars))))
    .map((a) => ({ label: fill(a.label, vars), href: a.href && fill(a.href, vars) }));
}

// ---- what is wrong right now ----

/** The topics that explain what "Needs attention" shows, the most telling first. */
export function topicsForNow(
  d: { services: Service[]; sites: Site[]; runtimes: Pick<Runtime, "kind">[]; hosts?: HostsStatus | null },
  settings: Pick<Settings, "siteServer"> | null | undefined,
  crashes: Record<string, Pick<ServiceCrashedEvent, "error">> = {},
): string[] {
  const out = new Set<string>();
  for (const s of d.services) {
    const why = crashes[s.id]?.error ?? (s.state === "failed" ? s.lastError : undefined);
    if (why === undefined) continue;
    if (/already in use|eaddrinuse/i.test(why)) out.add("port");
    if (s.kind === "php") out.add("php");
    out.add("failed");
    if (crashes[s.id] && !s.restartOnCrash) out.add("restart");
  }
  const on = d.sites.filter((s) => s.enabled);
  const server = siteServer(settings);
  const web = d.services.find((s) => isSiteServerService(s, server));
  const waiting = web?.state === "stopped" && d.services.some((s) => s !== web && isActive(s));
  if (on.length && (!d.runtimes.some((r) => r.kind === server) || web?.state === "failed" || waiting))
    out.add("site-down");
  if (on.some((s) => lacksHostsLine(s, d.hosts))) out.add("test-domain");
  return [...out];
}

// ---- finding ----

export interface HelpResults<T> {
  items: T[];
  /** Every word was found. Otherwise these are the closest, and the page says so. */
  exact: boolean;
}

/** Words that say nothing about what is looked for. */
const FILLER = new Set(
  "a about an and any are as at be but by can cant do does doesnt dont for from get give has have help how i if im in is isnt it its let make me my no not of on or our please should so that the there this to want was we what when where which who why will with wont would you your zero2dev".split(
    " ",
  ),
);

/** Words that say little beside another one. */
const SOFT = new Set(["find", "see", "show", "look"]);

const tokens = (s: string): string[] =>
  s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f'\u2019]/g, "")
    .split(/[^a-z0-9+]+/)
    .filter(Boolean);

/** "sharing", "shared" and "share" count as one word, and so do "ports" and "port". */
function stem(w: string): string {
  if (w === "https") return w;
  const s = w.replace(/(ing|ed|es|(?<!s)s|e)$/, "");
  return s.length < 3 ? w : s.replace(/([bdgmnprt])\1$/, "$1");
}

/** One letter wrong, missing, too many or swapped with its neighbour. */
function near(a: string, b: string): boolean {
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  const [x, y] = [a.slice(i), b.slice(i)];
  return (
    x.slice(1) === y.slice(1) ||
    x.slice(1) === y ||
    x === y.slice(1) ||
    (x.slice(0, 2) === y.slice(0, 2).split("").reverse().join("") && x.slice(2) === y.slice(2))
  );
}

/** How well a typed word matches a word of a text; the beginning of it is enough. */
function wordScore(typed: string, word: string): number {
  if (typed === word) return 4;
  if (stem(typed) === stem(word)) return 3;
  if (word.startsWith(typed)) return 2;
  if (word.length > 2 && typed.startsWith(word) && typed.length - word.length < 4) return 2;
  return typed.length > 4 && near(typed, word) ? 1 : 0;
}

/** The words of a question that say something; none while only "how do I" is typed. */
export function telling(query: string): string[] {
  const said = tokens(query).filter((w) => !FILLER.has(w) && (w.length > 1 || /\d/.test(w)));
  // "find the logs" is about the logs; "find" alone is about finding
  const firm = said.filter((w) => !SOFT.has(w));
  return [...new Set(firm.length ? firm : said)];
}

/** The fields of an entry with what a match in each is worth: the title above all. */
type Fields = [words: string[], worth: number][];

/** "won't start" is about trouble, "start" is not. */
const NEGATION = /\b(?:wo|do|does|ca|is|did)n['\u2019]?t\b|\b(?:not|never|cannot)\b/i;

function rank<T>(
  items: T[],
  fields: (item: T) => Fields,
  query: string,
  /** Comes first among those that match as well. */
  prefer: (item: T) => boolean = () => false,
): HelpResults<T> {
  const typed = telling(query);
  if (!typed.length) return { items: [], exact: true };

  // Of two that match as well, the one whose title has the very words comes first ("update zero2dev"), then the
  // preferred one.
  const phrase = tokens(query).join(" ");
  const found = items.map((item, at) => {
    const f = fields(item);
    const scores = typed.map((w) =>
      Math.max(...f.map(([ws, n]) => n * Math.max(0, ...ws.map((x) => wordScore(w, x))))),
    );
    const first = (` ${f[0][0].join(" ")} `.includes(` ${phrase} `) ? 2 : 0) + (prefer(item) ? 1 : 0);
    return { item, at, scores, first };
  });
  // A word that few entries have says more about what is meant than one that many have. A common one, such as
  // "use" in "port in use", helps to rank but does not have to be there; nor does the 1 of "exit status 1".
  const have = typed.map((_, i) => found.filter((x) => x.scores[i] > 0).length);
  const weight = have.map((n) => Math.log(1 + items.length / n));
  const rare = have.map((n, i) => n < items.length / 3 && typed[i].length > 1);
  const needed = rare.includes(true) ? rare : rare.map(() => true);
  const scored = found
    .map((x) => ({ ...x, sum: x.scores.reduce((sum, n, i) => sum + (n ? n * weight[i] : 0), 0) }))
    .filter((x) => x.sum > 0)
    .sort((a, b) => b.sum - a.sum || b.first - a.first || a.at - b.at);
  const full = scored.filter((x) => needed.every((is, i) => !is || x.scores[i] > 0));
  // A mention somewhere in the steps is noise beside an entry that is about it.
  const best = (list: typeof scored) => list.filter((x) => x.sum >= list[0].sum / 5).map((x) => x.item);
  return full.length ? { items: best(full), exact: true } : { items: best(scored).slice(0, 5), exact: false };
}

const TITLE = 10;
const WORDS = 4;
const TEXT = 1;

const topicFields = new Map(
  HELP_TOPICS.map((t): [HelpTopic, Fields] => {
    const text = [
      t.answer,
      ...(t.steps ?? []),
      t.warn,
      t.linesIn,
      ...(t.lines ?? []).flatMap((l) => [l.label, l.text]),
      ...(t.notes ?? []),
      ...(t.actions ?? []).map((a) => a.label),
    ].join(" ");
    // What every kind of trouble is called. For a bare word such as "nginx", how to use it comes before
    // what can go wrong with it.
    const [more, less] = t.group === "trouble" ? [" problem error working broken wrong fix", 0.5] : ["", 0];
    return [
      t,
      [
        [tokens(t.title), TITLE],
        [tokens(t.words + more), WORDS - less],
        [tokens(text.replace(/\{\w+\}/g, " ")), TEXT],
      ],
    ];
  }),
);

/** The topics for what was typed, best first: a match in the title, then in its other words, then in the text. */
export const searchHelp = (query: string): HelpResults<HelpTopic> =>
  rank(
    HELP_TOPICS,
    (t) => topicFields.get(t)!,
    query,
    (t) => t.group === "trouble" && NEGATION.test(query),
  );

/** The same search over short entries, such as the tutorials; only those with every word. */
export function searchTitled<T extends { title: string }>(items: T[], text: (item: T) => string, query: string): T[] {
  const r = rank(
    items,
    (x) => [
      [tokens(x.title), TITLE],
      [tokens(text(x)), WORDS],
    ],
    query,
  );
  return r.exact ? r.items : [];
}

/** Offered when nothing was found: words that have an answer. */
export const HELP_TRY = ["port", "certificate", "domain", "database", "version", "proxy", "terminal", "snapshot"];

// ---- the text for a bug report ----

export interface BugReportInput {
  status: Status | null;
  settings: (Settings & { hostsEnabled?: boolean }) | null;
  services: Service[];
  runtimes: Runtime[];
  sites: Site[];
  /** navigator.userAgent. */
  browser?: string;
}

/** Where the data folder is, without its path. */
const DATA_FOLDER: Record<string, string> = {
  exe: "next to the program",
  env: "chosen with ZERO2DEV_HOME",
  cwd: "in the current folder (development)",
};
const PROGRAMS = new Set(SERVICE_KINDS.map((k) => serviceKindLabel(k).toLowerCase()));
const REGEX_CHARS = /[.*+?^${}()|[\]\\]/g;

/**
 * An error text without what must not end up on a public page: folders, passwords and keys. What stands in
 * for them is in square brackets, because GitHub drops <words> like these.
 */
export function withoutPrivate(text: string, folders: [path: string, name: string][], secrets: string[] = []): string {
  let out = text;
  // A short number is a port, and worth reading.
  const hide = secrets.filter((x) => x.length > 3 && !/^\d{1,5}$/.test(x));
  for (const x of [...new Set(hide)].sort((a, b) => b.length - a.length)) out = out.replaceAll(x, "[hidden]");
  // The folders that are known get their name; either kind of slash, in any case.
  for (const [path, name] of [...folders].sort((a, b) => b[0].length - a[0].length)) {
    const parts = path.split(/[\\/]+/).filter(Boolean);
    if (!parts.length) continue;
    const at = parts.map((p) => p.replace(REGEX_CHARS, "\\$&")).join("[\\\\/]+");
    out = out.replace(new RegExp(`(?<![\\w.-])[\\\\/]*${at}(?![\\w-])`, "gi"), name);
  }
  return (
    out
      // user:password@ in an address, and e-mail addresses
      .replace(/\b([a-z][a-z0-9+.-]*:\/\/)[^\s/@]*@/gi, "$1[hidden]@")
      .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, "[hidden]")
      // password: ..., "secret": "...", --token ..., APP_KEY=...
      .replace(
        /([\w-]*(?:passw|pwd|secret|token|api_?key|credential|auth)[\w-]*["']?\s*[=:]\s*)("[^"]*"|'[^']*'|[^\s,;]+)/gi,
        "$1[hidden]",
      )
      .replace(/(--?[\w-]*(?:passw|pwd|secret|token|key)[\w-]*\s+)(?!-)\S+/gi, "$1[hidden]")
      .replace(/\b([A-Z][A-Z0-9_]{2,}=)("[^"]*"|'[^']*'|\S+)/g, "$1[hidden]")
      // every other path, also with spaces in it; the name of a program at its end is worth keeping
      .replace(
        /(?<![\w\]])(?:[a-z]:[\\/]|\\\\)(?:[^\\/:*?"'<>|\r\n]+[\\/]+)*([^\\/:*?"'<>|\r\n]*(?=[:"'])|[^\\/:*?"'<>|\s]*)/gi,
        (_all, last: string) => (/\.(exe|cmd|bat|dll)$/i.test(last) ? `[path]\\${last}` : "[path]"),
      )
      .replace(/(?<![\w/:.\]])\/(?:[\w.@+-]+\/)+[\w.@+-]*/g, "[path]")
      // keys and tokens
      .replace(/\b(?:[a-f0-9]{24,}|(?=\w*\d)[A-Za-z0-9_-]{36,})\b/gi, "[hidden]")
  );
}

const lines = (text: string): string[] => text.split(/\r?\n/);
const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/**
 * What is installed and how it runs, to paste into a bug report. Names, commands, folders and variables of
 * services and sites stay out of it, also where an error mentions them.
 */
export function bugReport(d: BugReportInput): string {
  const folders: [string, string][] = [];
  if (d.status?.homeDir) folders.push([d.status.homeDir, "[data folder]"]);
  if (d.status?.exeDir) folders.push([d.status.exeDir, "[program folder]"]);
  for (const s of d.services) if (s.cwd) folders.push([s.cwd, "[project folder]"]);
  for (const s of d.sites) if (s.root) folders.push([s.root, "[site folder]"]);
  const secrets = d.services.flatMap((s) => [...Object.values(s.env ?? {}), s.adminPassword ?? ""].flatMap(lines));
  // The names someone gave, unless one only says which program it is ("MariaDB").
  const names = [...d.services.map((s) => s.name), ...d.sites.flatMap((s) => [s.domain, s.name])]
    .filter((n) => n.length > 2 && !PROGRAMS.has(n.toLowerCase()))
    .sort((a, b) => b.length - a.length);
  // The names on the user's own domain say who they are. An error may write them in capitals.
  const hosts = d.sites
    .flatMap((s) => (s.publicHostname ? [s.publicHostname] : []))
    .sort((a, b) => b.length - a.length)
    .map((h) => h.replace(REGEX_CHARS, "\\$&"));
  const publicNames = hosts.length ? new RegExp(hosts.join("|"), "gi") : null;
  const clean = (text: string) => {
    let line = withoutPrivate(text, folders, secrets).replace(/\s+/g, " ").trim();
    if (publicNames) line = line.replace(publicNames, "[name]");
    for (const n of names) line = line.replaceAll(n, "[name]");
    return line.length > 300 ? `${line.slice(0, 300)}...` : line;
  };

  const out: string[] = [];
  const s = d.status;
  out.push(`Zero2Dev ${s?.version ?? "(version unknown)"}${s ? ` on ${s.os} ${s.arch}` : ""}`);
  if (s) out.push(`Data folder: ${DATA_FOLDER[s.homeSource] ?? "elsewhere"}`);
  if (d.browser) out.push(`Browser: ${d.browser}`);

  out.push("", "Runtimes:");
  for (const r of d.runtimes) {
    const more = [r.default ? "default" : "", r.source === "registered" ? "registered by path" : ""].filter(Boolean);
    out.push(`- ${kindLabel(r.kind)} ${r.version || "(version unknown)"}${more.length ? ` (${more.join(", ")})` : ""}`);
  }
  if (!d.runtimes.length) out.push("- none");

  out.push("", "Services:");
  for (const x of d.services) {
    const error = x.lastError && x.state !== "running" ? `: ${clean(x.lastError)}` : "";
    out.push(`- ${serviceKindLabel(x.kind)}${x.port ? `, port ${x.port}` : ""}, ${x.state}${error}`);
  }
  if (!d.services.length) out.push("- none");

  const server = siteServer(d.settings);
  const web = d.services.find((x) => isSiteServerService(x, server));
  const installed = d.runtimes.some((r) => r.kind === server);
  out.push("", "Sites:");
  out.push(`- ${count(d.sites.length, "site")}, ${d.sites.filter((x) => x.enabled).length} started`);
  out.push(`- Site server: ${serverLabel(server)}, ${web?.state ?? (installed ? "no service yet" : "not installed")}`);
  if (d.settings) {
    out.push(`- Ports: ${d.settings.proxyHttpPort} and ${d.settings.proxyHttpsPort}`);
    if (d.settings.hostsEnabled !== undefined) out.push(`- Hosts file: ${d.settings.hostsEnabled ? "on" : "off"}`);
    out.push(`- Certificate trusted by Windows: ${d.settings.trustLocalCA ? "switched on" : "switched off"}`);
    out.push("", `Download proxy: ${d.settings.downloadProxy ? "set" : "not set"}`);
  }
  return out.join("\n");
}
