# README and Agent Skills: LOGSPY

The goal is a README on the level of talker, dio and Sentry: a reader knows in 10 seconds what LOGSPY is, and has logs in the panel within 5 minutes.

## pub.dev limits that shape it

- pub.dev does not draw Mermaid. Diagrams are SVG files in `docs/assets/`, linked with absolute `https://raw.githubusercontent.com/...` URLs. GitHub shows the same images.
- Images and GIFs need absolute URLs. Keep the GIF under 5 MB.
- Each package has its own README. The `logspy` README is the full one; add-on READMEs are short and link back.
- `pubspec.yaml` `screenshots:` (up to 10) show in the pub.dev gallery.
- `topics:` (up to 5): `logging`, `debugging`, `network`, `devtools`, `remote-debugging`.

## `logspy` README, in order

1. **Header.**
   - LOGSPY wordmark (SVG)
   - one line: "Remote debugging for Flutter: console, errors and network calls from any device, live in your browser."
   - badges: pub version (shows the beta), pub points, likes, CI, coverage, license, platforms
   - a **Beta** notice linking to the versioning section
2. **Demo.** A GIF of a phone and the panel side by side: a tap, a request, the row appearing live.
3. **Contents.** A linked table of contents.
4. **Features.** Six short lines: console and errors, network with cURL, routes, storage, on-device viewer, recordings. Plus: "off by default, safe next to Sentry, Talker and Dio".
5. **Platforms.** A table: Android, iOS, web, macOS, Windows and Linux down the side, features across, all ticked. Footnotes for what doesn't apply (no element inspector, because Flutter draws to a canvas).
6. **Packages.** A table with the name, a version badge and one line each: `logspy`, `logspy_dio`, `logspy_talker`, `logspy_mcp`.
7. **Quick start.**
   - Step 1, run the server: `docker run -p 6752:6752 ghcr.io/<owner>/logspy-server`
   - Step 2: `flutter pub add logspy` and `dart run logspy:setup`
   - Step 3: three lines of Dart
   - Step 4: `flutter run --dart-define=LOGSPY_ENABLED=true …`
   - Step 5: open the panel
   - Each step is a copyable block.
8. **How it works.** An architecture diagram (app → LOGSPY → server → panel, plus recordings and the agent bridge) and a short paragraph.
9. **Platform setup.** What `logspy:setup` does on each platform, and the same changes by hand in `<details>` blocks.
10. **Integrations.** Dio, `http`, Talker, Sentry, Crashlytics, go_router and auto_route, Riverpod and Bloc (through Talker). Each has a code block and the order rule.
11. **Configuration.** A table of build flags and a table of `LogSpyConfig` fields.
12. **AI agents.** Install the skills, connect `logspy_mcp`, and link `llms.txt` ([below](#agent-skills)).
13. **Security and privacy.**
    - what leaves the device
    - redaction
    - keep it off in store builds
    - run the server on a private network or behind a password
14. **Versioning.** The beta promise, the shared version, links to the changelog and `MIGRATION.md`.
15. **Troubleshooting.** The ten most likely problems, each with the `logspy:doctor` message that points to it.
16. **Repository map.** The tree [below](#repository-map).
17. **Contributing, credits and license.** Credits PageSpy by HuolalaTech (MIT) for the protocol and server.

## Repository map

```text
logspy/
├── packages/
│   ├── logspy/                 core package
│   │   ├── bin/                setup and doctor commands
│   │   ├── lib/
│   │   │   ├── logspy.dart     public API (exports only)
│   │   │   └── src/
│   │   │       ├── core/       LogSpy, config, version, hook checks
│   │   │       ├── transport/  room, socket, heartbeat, buffer
│   │   │       ├── capture/    console, errors, network, routes, storage
│   │   │       ├── protocol/   message and atom encoding
│   │   │       ├── format/     ANSI, box lines, redaction, cURL
│   │   │       ├── recording/  buffer and upload
│   │   │       ├── ui/         float button, dialog, viewer, tokens.g.dart
│   │   │       └── platform/   io and web parts (conditional imports)
│   │   ├── test/
│   │   ├── CHANGELOG.md
│   │   └── README.md
│   ├── logspy_dio/
│   ├── logspy_talker/
│   └── logspy_mcp/
├── example/                    one app, six platforms, coexistence demos
├── docs/                       setup, integrations, config, protocol, agents, assets/
├── skills/
│   ├── logspy-setup/SKILL.md
│   └── logspy-debug/SKILL.md
├── tool/                       version sync, token generation, release
├── .github/                    CI, release, issue and PR templates
├── llms.txt
├── llms-full.txt
├── AGENTS.md
├── MIGRATION.md
├── CONTRIBUTING.md
├── CODE_OF_CONDUCT.md
├── LICENSE
├── .fvmrc
└── pubspec.yaml                workspace and melos scripts
```

## Agent skills

Skills use the open Agent Skills format: a `SKILL.md` with `name` and `description` front matter. They work in Claude Code, Codex, Cursor and other agents. Install with `npx skills add <owner>/logspy`, the same tool behind this repo's `skills-lock.json`, or by copying the folder.

### `logspy-setup`

The description says when an agent should use it: "Adds LOGSPY remote debugging to a Flutter app: dependencies, main.dart, platform files, Dio, Talker and Sentry wiring, and a check that logs reach the panel."

The agent follows these steps:

1. Read `pubspec.yaml` and `main.dart`, and find Dio, `http`, Talker, Sentry, Crashlytics and the router.
2. `flutter pub add logspy`, plus each matching add-on.
3. Wrap `main` in `LogSpy.run`, placed by the order rules (outermost with Sentry, `zoneSpecification` when the app has a zone).
4. Add `LogSpy.overlay` (or `wrapBuilder`) and `navigatorObserver`.
5. Add the Dio interceptor last, `LogSpyTalker.attach(talker)`, and the `http` wrapper.
6. `dart run logspy:setup --yes`, then `dart run logspy:doctor`.
7. Add the `--dart-define` flags to the launch config. Never turn LOGSPY on in a store build.
8. Report what changed and how to open the panel.

### `logspy-debug`

The description: "Reads a running app's live console, errors, network calls and recordings from a LOGSPY server through `logspy_mcp`, to find bugs."

The agent follows these steps:

1. Check that `logspy_mcp` is connected, and give setup steps if not.
2. `list_devices`, then pick the device by project and title.
3. Read errors first, then failed requests (`read_network` filtered by status 400 and above), then the routes leading up to them.
4. Give a short diagnosis, quoting the request (cURL) and the log lines.

The skill is read-only. It never sends anything to the device.

### `llms.txt`

- `llms.txt`: a short index of the docs pages with one line each.
- `llms-full.txt`: the docs joined into one file, so an agent can load everything in one read.

Both are generated in CI from `docs/`, so they never go stale.
