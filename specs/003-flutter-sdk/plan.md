# Implementation Plan: LOGSPY

**Branch**: not created yet | **Date**: 2026-12-14 | **Status**: Draft

**Input**: "Package the spy web as a Flutter package on pub.dev with full support for Android, iOS, web, Windows, Linux and macOS. Beta first, with a versioning system like talker or dio. A pro README with a structure map, setup, and AI skills for agents. Very easy setup on every platform. Works with Dio, Talker and Sentry without getting in their way. The name and brand are LOGSPY."

Related files:

- [research.md](./research.md): name search, how talker, dio and sentry version and release, and how they hook into errors.
- [contracts/public-api.md](./contracts/public-api.md): setup API, config, integrations and the setup command.
- [contracts/wire-protocol.md](./contracts/wire-protocol.md): what the device sends to the server.
- [readme-outline.md](./readme-outline.md): the README and the agent skills.

## Summary

LOGSPY is a remote debugger for Flutter apps. The app sends its console, errors, network calls, routes and storage to a live web panel. A tester also gets an on-device log viewer and can upload a recording with a note.

The product has three parts. Only the device side becomes the Flutter packages:

| Part                              | Where                 | What happens                                                                                               |
| --------------------------------- | --------------------- | ---------------------------------------------------------------------------------------------------------- |
| Device SDK                        | New repo `logspy`     | Pure Dart rewrite of `public/page-spy/index.min.js` and `smoke-test/client-logs.js`. Published on pub.dev. |
| Panel (React)                     | This repo, `src/`     | Stays a web app. Learns the LOGSPY device type. Its default brand becomes LOGSPY.                          |
| Server (Go, page-spy-api v1.11.0) | This repo, `backend/` | No protocol change. Published as a Docker image so users can start it with one command.                    |

The device SDK speaks the existing PageSpy protocol ([wire-protocol.md](./contracts/wire-protocol.md)). Upstream PageSpy does the same for React Native and HarmonyOS, so the server stays as it is.

The packages have no native code of their own. Platform reach comes from dependencies that support all six platforms. They are Flutter **packages**, not plugins.

## Decisions

1. **Brand and names.**
   - The brand is **LOGSPY** (the wordmark is all caps).
   - Dart names are `logspy` for packages and `LogSpy` for classes, because Dart style needs that case.
   - `logspy` and every add-on name below were free on pub.dev on 2026-12-14. The same name exists outside pub.dev: an old Perl tool on SourceForge, an inactive npm package and a Ruby gem. That doesn't block pub.dev.
2. **Package family, one shared version (like talker):**

   | Package         | What it is                                                                                                                                | In beta.1           |
   | --------------- | ----------------------------------------------------------------------------------------------------------------------------------------- | ------------------- |
   | `logspy`        | Core: connection, console, errors, system, `http` and `dart:io` network capture, routes, storage, on-device UI, recordings, setup command | Yes                 |
   | `logspy_dio`    | Dio interceptor                                                                                                                           | Yes                 |
   | `logspy_talker` | Forwards Talker logs, errors and HTTP entries                                                                                             | Yes                 |
   | `logspy_mcp`    | Command-line MCP server so AI agents can read live device logs                                                                            | beta.3              |
   | `logspy_logger` | Adapter for the `logger` and `logging` packages                                                                                           | Later, if asked for |

   Each add-on depends on the same `logspy` version. The core never depends on Dio, Talker or Sentry.

3. **Its own repo, `logspy`.** This replaces the earlier `packages/` folder in this fork. A professional package needs:

   - its own GitHub page, issues and stars
   - a pub.dev "Repository" link that says LOGSPY, not page-spy-web
   - CI with Mac, Windows and Linux runners

   It also keeps Dart tooling out of this Yarn repo, so the constitution needs no change. The protocol contract stays here and is mirrored in `logspy/docs/protocol.md`.

4. **Versioning: Sentry-style beta numbers, talker-style shared version, dio-style changelog.** Details in [Release and versioning](#release-and-versioning).
5. **Pure Dart on all six platforms, web included.** On web the code uses `package:web` and `dart:js_interop`, so pub.dev marks the packages WASM-ready.
6. **Never gets in the way.** LOGSPY may fail, but the app must not notice. See [Working with other packages](#working-with-other-packages).
7. **Off unless turned on.** With `LOGSPY_ENABLED` unset, `LogSpy.run` runs the app body directly: no socket, no hooks, no overlay. No server, project, secret or brand is built in.
8. **The UI starts from the panel's tokens.** A script generates `tokens.g.dart` from this repo's `src/styles/shadcn.css`. Apps can pass a `LogSpyTheme`. The UI is dark only, with 48 dp touch targets.
9. **Time zone is configurable.** The default is device local time. Tobank's config sets Asia/Tehran (UTC+03:30).
10. **Every publish needs the owner's yes.** The first upload of each package is manual. After that a protected GitHub environment holds each release until approved.

## Release and versioning

| Topic                        | Rule                                                                                                                                                                                                                                                                         | Taken from                          |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------- |
| Version numbers              | `1.0.0-beta.1`, `-beta.2`, … then `1.0.0-rc.1`, … then `1.0.0`. After 1.0, semantic versioning; a breaking change bumps the major.                                                                                                                                           | Sentry (`10.8.0-beta.0` → `10.8.0`) |
| One version for all packages | `logspy`, `logspy_dio`, `logspy_talker` and `logspy_mcp` always share one number. A release bumps all of them, even with no change.                                                                                                                                          | Talker (all at 5.3.0)               |
| Changelog                    | Each package has a `CHANGELOG.md`, with `## Unreleased` on top. Entries go there in the same pull request as the change. A release renames it to the version and date. Breaking changes get a **Breaking** heading and a section in `MIGRATION.md`.                          | Dio                                 |
| Beta promise                 | During beta the API may change between betas, but every change is in the changelog and the README shows a beta badge. `logspy: ^1.0.0-beta.1` picks up later betas automatically. Users only get 1.0.0 once it exists.                                                       |                                     |
| Version in code              | `lib/src/version.dart` is generated from `pubspec.yaml`. CI fails if they differ. The device sends it to the panel (`logspy/1.0.0-beta.1`).                                                                                                                                  |                                     |
| Workspace                    | A pub workspace with melos scripts: `analyze` (fatal infos), `format`, `test` (VM and Chrome), `publish-dry-run`, `version`.                                                                                                                                                 | Dio                                 |
| Flutter version              | `.fvmrc` pins the development Flutter version. CI tests the lowest supported version (Flutter 3.27, Dart 3.6, the first with pub workspaces) and current stable.                                                                                                             | Talker                              |
| Tags and publishing          | One tag `v<version>` per release. After the first manual upload, every package is set to automated publishing from GitHub Actions on pub.dev. No stored token. The workflow publishes `logspy` first, then the add-ons, and waits for approval in the `pub.dev` environment. | pub.dev automated publishing        |
| Docs-only fix                | `+1` build suffix, for example `1.0.0+1`, needs no code change.                                                                                                                                                                                                              | Dio (`5.8.0+1`)                     |

### Release train

| Release        | Contains                                                                                                      |
| -------------- | ------------------------------------------------------------------------------------------------------------- |
| `1.0.0-beta.1` | Phases 0 to 5: connection, console, errors, system, network, Dio, Talker, setup command, README, agent skills |
| `1.0.0-beta.2` | Phases 6 and 7: routes, storage, on-device UI                                                                 |
| `1.0.0-beta.3` | Phases 8 and 9: recordings, `logspy_mcp`                                                                      |
| `1.0.0-rc.1`   | Phase 10: appstudio-runtime on LOGSPY, fixes from beta feedback                                               |
| `1.0.0`        | No open bugs from the release candidate for two weeks                                                         |

## Working with other packages

The full API is in [public-api.md](./contracts/public-api.md). These are the rules the code and tests must hold:

1. **Every hook chains.**
   - `FlutterError.onError`, `PlatformDispatcher.onError`, `debugPrint` and `HttpOverrides` keep the earlier handler and call it.
   - `PlatformDispatcher.onError` returns whatever the earlier handler returned (`false` when there was none), so the app's behaviour doesn't change.
2. **LOGSPY's own failures stay inside.**
   - Server down, socket errors and serialisation errors are caught, retried and shown only in the LOGSPY viewer.
   - They never reach `FlutterError`, `PlatformDispatcher`, Sentry or Crashlytics.
3. **Sentry.**
   - `LogSpy.run` goes outermost, with `SentryFlutter.init` inside it.
   - LOGSPY's zone only reads `print`. It never calls `ensureInitialized`, so Sentry's own zone on web causes no zone mismatch. LOGSPY starts talking to platform channels only after the app's binding exists.
   - Apps that already have a zone use `LogSpy.init` + `LogSpy.zoneSpecification`.
4. **Talker.**
   - `logspy_talker` listens to `talker.stream`. It never replaces the app's `TalkerObserver`; Talker allows only one.
   - Talker also prints every entry, so console capture drops the printed copy of entries it already received through the stream. A test checks that there are no duplicates.
5. **Dio.**
   - The interceptor only reads. It always calls `handler.next`, never resolves or rejects, and never adds or changes headers.
   - It works next to `talker_dio_logger`, `sentry_dio`, retry and cache interceptors. The README says to add it last, so it sees the final request.
6. **No double network rows.**
   - On Android, iOS and desktop, `HttpOverrides` sees Dio's default adapter too.
   - The Dio interceptor registers each request before it is sent, and the `HttpOverrides` capture skips requests already registered.
   - Dio adapters that bypass `dart:io` (`native_dio_adapter`, `cupertino_http`) are covered by the interceptor alone.
7. **Handlers set after LOGSPY that don't chain.** Example: `FlutterError.onError = FirebaseCrashlytics.instance.recordFlutterFatalError`. They replace LOGSPY's hook. After the first frame LOGSPY checks its hooks, and if one is gone, shows a warning with the fix.
8. **No jank.**
   - On native, bodies over 64 KB are encoded on a background isolate.
   - On web, large work is split across frames.
   - Buffers are capped: 2,000 viewer rows and 5,000 recording items.

## Panel changes (this repo)

| Change                                                                                    | File                                                | Phase |
| ----------------------------------------------------------------------------------------- | --------------------------------------------------- | ----- |
| Recognise `logspy/x.y.z(-beta.n)` as a client type, with logo and name "LOGSPY"           | `src/utils/brand.ts`, `src/assets/image/logspy.svg` | 1     |
| Linux regex also matches `linux/6.1`                                                      | `src/utils/brand.ts:201`                            | 1     |
| Widen the client type union with `'logspy'`                                               | `src/types/`                                        | 1     |
| Show the System tab for LOGSPY devices, with a Flutter system view                        | `src/pages/Devtools/index.tsx:103`, `SystemPanel`   | 1     |
| Hide the console input for LOGSPY devices (Dart can't run code sent at runtime)           | `ConsolePanel/components/FooterInput`               | 1     |
| Default brand LOGSPY when `VITE_BRAND_NAME` is unset. Tobank's `.env` keeps "Spy Tobank". | `src/utils/brand.ts`                                | 4     |
| Publish the panel and server as `ghcr.io/<owner>/logspy-server`                           | `.github/workflows/`, `Dockerfile`                  | 4     |
| `AppStorage` entry for LOGSPY devices                                                     | `src/store/platform-config.ts`                      | 6     |
| Recordings list and viewer show LOGSPY devices                                            | `src/pages/Recordings`                              | 8     |

## Phases

S is about a day, M a few days, L about a week or more.

### Phase 0: Foundation (M)

- Create the `logspy` repo (layout in [readme-outline.md](./readme-outline.md#repository-map)):
  - pub workspace and melos scripts
  - `.fvmrc`, `analysis_options.yaml` with strict lints, `renovate.json`
  - LICENSE (MIT, keeping the upstream PageSpy copyright line), `CODE_OF_CONDUCT.md`, `CONTRIBUTING.md`, `AGENTS.md`
  - issue and pull request templates
- `flutter create --template=package` for `logspy`, `logspy_dio` and `logspy_talker`, each with `CHANGELOG.md` starting at `## Unreleased`. One `example/` app with all six platform folders.
- CI:
  - Linux runner: analyze, format, test on VM and Chrome, build Linux, web and Android
  - Mac runner: build iOS (no signing) and macOS
  - Windows runner: build Windows
  - both the lowest supported Flutter and stable
  - a version-sync check
- Release workflow (`v*` tag, `pub.dev` environment with required approval), switched on after the first manual upload.

**Exit:** CI is green on empty packages, and `melos run publish-dry-run` passes.

### Phase 1: Core (L)

- `LogSpySocket`: create the room, join, heartbeat, retry, reconnect when the app returns to the foreground. Keep a bounded buffer and resend it after `debugger-online`.
- Console (`print` in zone mode, `debugPrint`, `LogSpy.log`), errors, `client-info` and `system`.
- Dart values sent as the panel's atom format, expanded up to a depth limit.
- Panel changes marked Phase 1.
- Tests:
  - message shapes against the contract
  - a fake server (VM)
  - an integration test against the local Docker backend

**Exit:** on all six platforms the example app shows in the room list as LOGSPY with the right OS, and its prints, errors and system info reach the panel.

### Phase 2: Network (M)

- `HttpOverrides` capture on Android, iOS and desktop, chained to any earlier override.
- `LogSpyHttpClient` wrapper for `package:http` on all platforms.
- `logspy_dio` interceptor, and the shared request registry that prevents double rows.
- Redact secrets before sending (`Authorization`, cookies, tokens; the rules come from `log-format.js`). Cut bodies over 2 MB.

**Exit:** `http`, Dio (default and native adapters) and `Image.network` calls each show once in the panel on all six platforms, and the panel's cURL works.

### Phase 3: Works with others (M)

- `logspy_talker`, with print dedupe.
- Coexistence tests in `example/` and CI. Each runs once with LOGSPY initialised first and once with it second:

  | With                                         | What the test checks     |
  | -------------------------------------------- | ------------------------ |
  | Sentry                                       | both get the error       |
  | Crashlytics-style handler that doesn't chain | LOGSPY warns             |
  | Talker + `talker_dio_logger`                 | no duplicates            |
  | Retry interceptor                            | every attempt shows      |
  | App with its own zone                        | no zone mismatch warning |

- Fault tests: server down, server slow, malformed frames, 10,000 logs a second. The app must not slow down, and must never throw because of LOGSPY.

**Exit:** all coexistence and fault tests pass on CI.

### Phase 4: Easy setup (M)

- `LogSpyConfig.fromEnvironment()` reads `LOGSPY_ENABLED`, `LOGSPY_SERVER`, `LOGSPY_PROJECT`, `LOGSPY_SSL` and `LOGSPY_SECRET`. Turning it on is a build flag, not a code change.
- `dart run logspy:setup` fixes the platform files, shows each change first, and has `--check` for CI:

  | Platform            | Change                                                                                           |
  | ------------------- | ------------------------------------------------------------------------------------------------ |
  | Android             | `INTERNET` permission; cleartext allowed only for the LOGSPY host, only in debug and profile     |
  | iOS                 | Local network usage text, and an App Transport Security exception only for a plain `http` server |
  | macOS               | `com.apple.security.network.client` in both entitlement files                                    |
  | Web, Windows, Linux | Nothing needed                                                                                   |

- `dart run logspy:doctor` checks the server, the WebSocket upgrade and CORS (for web), and says what to fix.
- Server image `logspy-server` on ghcr.io (`docker run -p 6752:6752 …`). Panel default brand LOGSPY.

**Exit:** a new Flutter app goes from nothing to logs in the panel in under five minutes on each platform, following only the README.

### Phase 5: Docs and agents (M)

- The README in full, following [readme-outline.md](./readme-outline.md). Diagrams are committed as SVG, because pub.dev doesn't draw Mermaid.
- `docs/` pages: setup per platform, integrations, configuration, protocol, troubleshooting, versioning.
- Agent skills `logspy-setup` and `logspy-debug`, `llms.txt` and `llms-full.txt`, and `AGENTS.md`.
- Dartdoc on every public symbol. `pana` score of 150/160 or more.
- **Release `1.0.0-beta.1`**: the first manual upload of each package after the owner's yes, then switch on automated publishing.

### Phase 6: Routes and storage (S)

- `LogSpy.navigatorObserver` for Navigator, go_router and auto_route. It writes route lines that the panel's Routing tab already reads.
- SharedPreferences snapshot as `AppStorage`, plus a hook for Hive and other stores.

### Phase 7: On-device UI (L)

- Float button: draggable, sticks to an edge, remembers its place, shows the connection state.
- Dialog: room, connection, copy debug link, Logs switch, settings, upload.
- Viewer:
  - tabs Console, Network, Routes, Storage, Errors and System, with search and filters
  - select, copy, copy all, download, clear
  - cURL and "copy request and response" for network rows
- Download: a browser download on web, the share sheet on Android and iOS, a save dialog on desktop.
- `LogSpy.overlay` and `LogSpy.wrapBuilder(existingBuilder)` for apps that already use `MaterialApp.builder`.
- Widget and golden tests at phone and desktop sizes.
- **Release `1.0.0-beta.2`.**

### Phase 8: Recordings (M)

- Recording buffer and upload with a required note, using the same contract as [002 recordings-api](../002-spy-tobank-closeout/contracts/recordings-api.md).
- Panel: LOGSPY devices in the recordings list and viewer.

### Phase 9: Agent bridge, `logspy_mcp` (M)

- A Dart command-line MCP server (`dart pub global activate logspy_mcp`). It signs in to the panel with its password and joins rooms as a debugger.
- Read-only tools:
  - `list_devices`, `read_console`, `read_network`, `get_request` (with cURL)
  - `read_routes`, `list_recordings`, `get_recording`
- Secrets stay redacted.
- Setup snippets for Claude Code, Codex and Cursor in `docs/agents.md`, used by the `logspy-debug` skill.
- **Release `1.0.0-beta.3`.**

### Phase 10: appstudio-runtime and release candidate (S)

- `MIGRATION.md` for appstudio-runtime:
  - replace `lib/utils/web_debugger*.dart`
  - map `ENABLE_WEB_DEBUGGER`, `WEB_DEBUGGER_API` and `WEB_DEBUGGER_PROJECT` to the `LOGSPY_*` flags
  - remove `client_logs.js`
- This repo's constitution says Claude must not modify or run appstudio-runtime. You apply it there, or lift the rule for this step.
- Fix beta feedback. **Release `1.0.0-rc.1`**, then `1.0.0`.

## Risks

| Risk                                                                 | Mitigation                                                                                                                       |
| -------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| Another package changes a hook after LOGSPY                          | Chain on our side, check hooks after the first frame, and warn with the fix.                                                     |
| Apps with their own zone, or Sentry on web                           | `LogSpy.run` goes outermost and never calls `ensureInitialized`; `init` + `zoneSpecification` for apps that already have a zone. |
| Mobile socket drops in the background                                | Reconnect on resume; bounded buffer; flush from `latestId`.                                                                      |
| Noisy apps                                                           | Batching, capped buffers, capture settings, background-isolate encoding.                                                         |
| Personal data in logs                                                | Off by default, secrets redacted, a privacy section in the README, read-only MCP.                                                |
| "spy" names in app stores usually mean watching someone else's phone | The description says it debugs your own app, is off by default, and should not ship on in release builds.                        |
| page-spy-api changes its protocol                                    | The contract names v1.11.0. CI tests against the pinned server image.                                                            |
| An app pins `^1.0.0-beta.1` and a beta breaks it                     | Breaking changes are always in the changelog and `MIGRATION.md`; betas are labelled in the README.                               |

## Open questions

1. **Publisher.** Your personal pub.dev account, or a verified publisher? A verified publisher (for example `logspy.dev`) needs a domain you can add a DNS record to. It shows a checkmark on pub.dev and can be added later.
2. **GitHub owner for the `logspy` repo and the server image.** Your personal account (`alisinaee`) or an organisation?
3. **appstudio-runtime.** Will you apply Phase 10 yourself, or lift the constitution rule for that step?
