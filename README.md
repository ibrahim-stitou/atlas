<div align="center">

<p><b>English</b> · <a href="README.fr.md">Français</a></p>

<img src="docs/assets/logo.png" alt="Atlas Logo" width="112" />

# Atlas

**The lightweight, native IDE built for coding with Claude.**

Everything you expect from a modern IDE (LSP, terminal, Git, tests, debugging),
in a fast native app with Claude woven directly into the core of the editor.

[![Download for Windows](https://img.shields.io/badge/Download-Windows-0078D6?style=for-the-badge&logo=windows&logoColor=white)](https://github.com/ibrahim-stitou/atlas-releases/releases/latest)
[![Download for macOS](https://img.shields.io/badge/Download-macOS-000000?style=for-the-badge&logo=apple&logoColor=white)](https://github.com/ibrahim-stitou/atlas-releases/releases/latest)
[![Download for Linux](https://img.shields.io/badge/Download-Linux-FCC624?style=for-the-badge&logo=linux&logoColor=black)](https://github.com/ibrahim-stitou/atlas-releases/releases/latest)

![Tauri 2](https://img.shields.io/badge/Tauri-2-24C8DB?logo=tauri&logoColor=white)
![Rust](https://img.shields.io/badge/Rust-native-CE422B?logo=rust&logoColor=white)
![SolidJS](https://img.shields.io/badge/SolidJS-CodeMirror%206-2C4F7C?logo=solid&logoColor=white)
![Powered by Claude](https://img.shields.io/badge/Powered%20by-Claude-D97757)
[![GPL-3.0 License](https://img.shields.io/badge/license-GPL--3.0-blue)](LICENSE)

<a href="https://youtu.be/5FtUp2TsP_A"><img src="docs/assets/demo.gif" alt="Atlas demo: quick file opening, Claude editing code, Git diff review, command palette, light theme, and integrated terminal" width="900" /></a>

<sub>▶ <a href="https://youtu.be/5FtUp2TsP_A">Watch the full video demo on YouTube (52 s)</a></sub>

</div>

---

## Why Atlas

Modern IDEs ship an entire web browser and a Node.js runtime. Atlas takes the opposite approach:
a **Rust** core, the **system WebView**, and a **SolidJS** UI with no virtual DOM.
The result: an app that launches fast, uses minimal resources, and leaves room for what matters—your code and Claude.

| | Typical Electron IDE | **Atlas** |
|---|---|---|
| Rendering engine | Bundled Chromium | System WebView (WebView2 / WebKit) |
| Core | Node.js | **Native Rust** |
| Installer size | ~100 MB+ | **~4 MB** |
| Claude | just another extension | **built-in**: sessions, diffs, editor context |

## Screenshots

<div align="center">
<img src="docs/assets/screenshot-claude.png" alt="Atlas: the editor and the Claude panel after adding a method and its test" width="900" />
<br /><sub><b>Claude works inside your project</b>: file reads, edits, and test runs visible step by step right next to your code.</sub>
</div>

<table>
<tr>
<td width="50%"><img src="docs/assets/screenshot-git.png" alt="Side-by-side Git diff with hunk-by-hunk staging" /><br /><sub><b>Built-in Git</b>: side-by-side diff, hunk-by-hunk staging.</sub></td>
<td width="50%"><img src="docs/assets/screenshot-palette.png" alt="Command palette grouped by category" /><br /><sub><b>Command palette</b>: recent commands on top, shortcuts visible.</sub></td>
</tr>
<tr>
<td width="50%"><img src="docs/assets/screenshot-light.png" alt="Light theme with integrated terminal" /><br /><sub><b>Themes and terminal</b>: GitHub light theme, tabbed terminal.</sub></td>
<td width="50%"><img src="docs/assets/screenshot-debug.png" alt="Debug session with breakpoints and variables" /><br /><sub><b>Debugging</b>: breakpoints, variables, call stack.</sub></td>
</tr>
</table>

## Features

### ✨ Claude at the Core
- **Inline suggestions** (ghost text) and **inline edits** with `Ctrl+K`
- Chat panel with `@file`, `@selection`, `@problems`, `@terminal`, and `@changes` mentions
- **Diff-based edit review**: accept or reject every proposed change individually
- Resume your Claude Code sessions and browse project conversation history
- **Transparent usage tracking**: context window gauge, tokens and cost per model, subscription quota (5 h and weekly), one-click compaction, and history with CSV export
- **Flexible authentication**: Claude account (Pro, Max, Team), Console API key, long-lived token, Amazon Bedrock, Google Vertex AI, or Microsoft Foundry
- Generated commit messages, pre-commit change review, and *Explain* / *Write tests* actions right above functions

### 🧠 Code Intelligence (LSP)
- Type-as-you-go completion, snippets, auto-imports, and signature help
- Inlay hints (types, parameter names) and semantic highlighting
- Go to definition, find references, peek preview, and workspace symbol search (`Ctrl+T`)
- Refactorings, call and type hierarchies, and Outline view
- Emmet, auto-closing tags, and format on save

### 📂 Every File, Every Language
- **Built-in viewer**: PDFs, images (fit, actual size, zoom, dimensions), audio and video open in a tab; other binaries show their type and first bytes, with "Open in application" and "Reveal in file explorer"
- **70+ highlighted languages**: SQL (PostgreSQL, MySQL, SQL Server, PL/SQL), Go, C, C++, C#, Ruby, Shell, PowerShell, Dockerfile, TOML, Lua, Dart, Swift, R, Haskell, Elixir, Clojure, Protobuf, LaTeX…; `Dockerfile`, `Makefile`, `Gemfile`, `.env` recognized by name
- **One-click language servers**: TypeScript, Python, Rust, Go, C/C++, Java, PHP, CSS/HTML/JSON, YAML (docker-compose, GitHub Actions, Kubernetes schemas), Bash, Dockerfile, SQL, TOML, Svelte, C#, Ruby, Dart, Lua
- Live Markdown preview: local images, HTTPS images and badges (downloaded by Atlas, never loaded by the window itself); live SVG preview with zoom (Ctrl+Shift+V)
- **Frameworks detected, ready to run**: Django, Flask, FastAPI (with the project's `.venv`, uv or Poetry), Rails, .NET (each runnable project of a solution, `dotnet watch`), Flutter and Dart, Go, Phoenix, Symfony, Deno, Swift, CMake, sbt, Zig and Makefile targets; Next.js, Nuxt, Angular, NestJS, SvelteKit, Astro, Expo… are named next to their npm scripts

### ☕ Java, Spring Boot & Jakarta EE
- Java language server (Eclipse JDT LS) installed in one click and run with your own JDK (Java 21 or later); Maven and Gradle projects are imported automatically, Lombok included
- Highlighting for Java, Kotlin, Groovy (`build.gradle`), XML (`pom.xml`, `web.xml`), YAML and `.properties` (Spring configuration), and JSP
- Maven and Gradle tasks (wrapper first): `spring-boot:run`, `bootRun`, `jetty:run`, `quarkus:dev`, and more; compiler errors land in **Problems**
- JUnit 4/5 tests in the test explorer, including `@Nested` and parameterized tests, run through Surefire or Gradle; debug a single test, and JaCoCo line coverage in the editor (no change to your `pom.xml`)
- Go to definition inside libraries: F12 on a JDK or Maven/Gradle class opens its attached source, or the decompiled class
- **Run button** in the title bar (Ctrl+F5): starts the project's application — `spring-boot:run` / `bootRun` (embedded Tomcat), Quarkus, Jetty, npm `dev`/`start`, `cargo run`, `php artisan serve`… — with stop, restart and a configuration picker. A Maven `war` with no server declared runs on **Tomcat 10.1** (Tomcat 9 for `javax.servlet`), downloaded and started by Cargo without touching your `pom.xml`
- Spring Boot: **Java: New Spring Boot Project…** (Spring Initializr: Maven or Gradle, Boot and Java versions, jar or war, dependencies), and completion of `application*.properties` / `.yml` keys with types, defaults and descriptions from the project's own jars
- Debugging with F5: breakpoints, call stack, variables and expressions; the main class and classpath come from the project, and `launch.json` can attach to a running server (Tomcat, WildFly, `spring-boot:run`) on its JDWP port

### 🐞 Debugging
- Python (`debugpy`), PHP (`Xdebug`, including Laravel in Docker), Node.js / TypeScript, Rust, and Java (`java-debug` in JDT LS)
- VS Code-compatible `launch.json`, conditional breakpoints, logpoints, and break on exception
- Watch expressions, hover values, and live variable editing
- Floating debug toolbar

### 🌿 Git & GitHub
- Status, diff, hunk-by-hunk staging, commit, branches, stash, tags, and rebase
- Three-way merge conflict resolution, inline blame, and commit graph
- GitHub pull requests: list, review, and comment

### 🖥️ Terminal, Tasks & Tests
- Tabbed and split terminals with PowerShell, Git Bash, WSL, and cmd profiles
- Automatic detection of `npm`, `composer`, `cargo`, `artisan`, Maven, Gradle, and `docker compose` tasks, plus Python, Ruby, .NET, Flutter/Dart, Go, Elixir, Deno, Swift, CMake, sbt, Zig and `make`
- **Run button** (Ctrl+F5) to start, stop, and restart the project's application
- Test explorer (`pytest`, `PHPUnit`/`Pest`, `vitest`/`jest`, `cargo test`, JUnit via Maven or Gradle) with gutter coverage indicators
- Tabbed bottom panel: **Terminal**, **Problems** (filter by severity, text, or active file, with *Fix with Claude*), **Language Server Output**, and **Debug Console**

### 🎨 Polished Interface
- Built-in themes (Dark, Light, High Contrast, GitHub, Dracula, Nord, Monokai, Solarized) and icon themes
- Command palette, resizable panels, zoom, and notifications
- UI available in **English** and **French**, switchable without restarting

### 🧩 Extensions & Marketplace
- **Extensions** view (`Ctrl+Shift+X`): install `.atlasx` packages or VS Code `.vsix` extensions (color and icon themes, snippets, languages, TextMate grammars, settings), enable or disable them globally or per project
- **Open VSX** in one click: search it, browse the most downloaded themes, languages and snippets, install the project's recommendations, and get updates for what you installed from it
- **Detail page before installing** any extension (catalog, Open VSX or installed): README, publisher, license, versions, requested permissions, and what Atlas will actually use; filter by category; optional automatic updates (never for new permissions)
- **Atlas catalog** from the public Git index [atlas-extensions](https://github.com/ibrahim-stitou/atlas-extensions): every package **signed** by its publisher (minisign, key pinned on first install), SHA-256 checked, blocklist that disables withdrawn extensions; detail page with README, screenshots, requested permissions, versions and compatibility, and the points flagged by the **automatic analysis** of each package (unexpected binaries, broad permissions, known vulnerable dependencies)
- **Extensions with code** in an isolated **WebAssembly** sandbox (Rust or TypeScript, versioned `atlas:api`): commands, views, settings, language features; network, programs, secrets and terminal only with your consent, with an access log and a profiler
- **Extensions for Claude**: an extension can bring a Claude Code plugin (commands, agents, skills, MCP servers, hooks), `@` context providers, checks run on Claude's change set, custom code lens actions, and MCP tools allowed without asking; community MCP servers and skills have their own section

<div align="center">
<img src="docs/assets/screenshot-welcome.png" alt="Atlas welcome screen" width="900" />
</div>

## Installation

Download the latest release from the **[Releases](https://github.com/ibrahim-stitou/atlas-releases/releases/latest)** page.

| OS | File | Requirements |
|---|---|---|
| **Windows** | `Atlas_x.y.z_x64-setup.exe` (recommended) or `.msi` | Windows 10 or 11, 64-bit |
| **macOS** | `Atlas_x.y.z_universal.dmg` | macOS 11 Big Sur or later, Apple Silicon or Intel |
| **Linux** | `.AppImage`, `.deb`, or `.rpm` | x86_64, WebKitGTK 4.1 (Ubuntu 22.04 or later) |

Atlas updates itself automatically: new versions are downloaded in the background, and a notification prompts you to **Restart to update** (can be disabled in Settings → Window).

> [!NOTE]
> Installers are not yet code-signed. On first launch:
> - **Windows**: if SmartScreen appears, click *More info*, then *Run anyway*.
> - **macOS**: right-click Atlas in *Applications* and choose *Open*. If macOS reports that the app "is damaged", run `xattr -cr /Applications/Atlas.app` in Terminal, then open it again.

### Getting Started
1. Install [Claude Code](https://code.claude.com). Sign in directly from the Claude panel in Atlas (**Account** button).
2. Launch Atlas and open a folder.
3. Open a file: if its language server is missing (`pyright`, `intelephense`, `typescript-language-server`, `rust-analyzer`, Eclipse JDT LS for Java, `yaml-language-server`, `csharp-ls`, `sqls`, etc.), click **Install** in the status bar.

## Your Credentials Stay Local

Atlas **does not handle authentication itself**: it drives the `claude` CLI installed on your machine.
Signing in to a Claude account happens through Claude Code in your browser. Any Console API key,
long-lived token, or cloud provider key entered in Atlas is stored in your **OS keychain**
(Windows Credential Manager, macOS Keychain, Secret Service)—never in `settings.json`
or log files, and only passed to the `claude` process as an environment variable. See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#authentification) for details.

## Development

> This repository contains the source code. Installers and updates are published in
> [atlas-releases](https://github.com/ibrahim-stitou/atlas-releases). Contributions are welcome—see
> [CONTRIBUTING.md](CONTRIBUTING.md).

Prerequisites: Node ≥ 20, pnpm, stable Rust (MSVC on Windows), and [Claude Code](https://code.claude.com).

```bash
pnpm install
pnpm dev                    # start the app in development mode
pnpm build                  # build installers for your platform
pnpm test                   # run UI tests (Vitest)
cargo test --workspace      # run Rust core tests
```

### Technical Documentation

| Document | Contents |
|---|---|
| [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) | setup, commands, where things go, unit and end-to-end tests, CI, conventions, troubleshooting |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | overview, map of the Rust and UI code, data, child processes, Claude Code integration, security |
| [docs/RELEASING.md](docs/RELEASING.md) | publishing a release, release workflow, secrets, automatic updates, signing |
| [docs/EXTENSIONS.md](docs/EXTENSIONS.md) | extension package format (`.atlasx`), VS Code `.vsix` import, Open VSX, catalog, signing, extensions for Claude |
| [docs/EXTENSIONS-HOST.md](docs/EXTENSIONS-HOST.md) | extensions with code: WebAssembly host, `atlas:api`, permissions, Rust and TypeScript |
| [docs/ROADMAP.md](docs/ROADMAP.md) | major project milestones |
| [docs/BACKLOG.md](docs/BACKLOG.md) | detailed backlog, priorities, and progress |

The technical documentation is written in French.

### Publishing a Release

Bump the version in `apps/desktop/src-tauri/tauri.conf.json` and `Cargo.toml`, then push a tag:

```bash
git tag v0.5.3
git push origin v0.5.3
```

GitHub Actions builds Windows, macOS, and Linux, signs the updates, and publishes the release in
[atlas-releases](https://github.com/ibrahim-stitou/atlas-releases/releases). Existing installations then
offer the update. Details and troubleshooting: [docs/RELEASING.md](docs/RELEASING.md).

### Project Structure

```
apps/desktop/
  src/                 SolidJS UI (components/, lib/, styles)
  src-tauri/           Tauri app: Rust commands, configuration, icons
  e2e/                 Playwright end-to-end tests
crates/atlas-core/     file system, search (ripgrep), disk watching, local history
crates/atlas-claude/   Claude Code CLI driver, sessions, credentials, MCP
crates/atlas-term/     integrated terminal (native pseudo-terminal)
crates/atlas-lsp/      language server catalog and installation (including Eclipse JDT LS and java-debug)
crates/atlas-git/      Git and GitHub (git and gh CLIs)
crates/atlas-ext-host/ isolated WebAssembly host for extensions with code (wasmtime)
docs/                  technical documentation, roadmap, backlog
.github/workflows/     CI (ci.yml) and release (release.yml)
```

## License

Atlas is free software, distributed under the [GNU GPL v3 or later](LICENSE): you may use, study, modify,
and redistribute it, provided that the modified versions you distribute stay under the same license, with
their source code.

The bundled spelling dictionaries keep their own licenses: MPL 2.0 for French (Dicollecte), and the SCOWL
license for English (see `apps/desktop/src-tauri/dictionaries/`).

Official updates are signed with the author's key: a modified build cannot pass itself off as an Atlas update.

---

<div align="center">
<sub>Atlas is an independent project, not affiliated with Anthropic. "Claude" is a trademark of Anthropic.</sub>
</div>
