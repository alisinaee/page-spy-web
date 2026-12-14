# Research: LOGSPY

Checked 2026-12-14.

## 1. Name

- pub.dev (`https://pub.dev/api/packages/<name>`): `logspy`, `log_spy`, `logspy_dio`, `logspy_talker`, `logspy_sentry`, `logspy_logger`, `logspy_http`, `logspy_mcp`, `logspy_cli` and `logspy_flutter` all returned 404 (free). `dio` returned 200, which confirms the check works. pub.dev treats names that differ only by underscores as the same, so both forms were checked.
- Similar packages already on pub.dev: `dio_spy`, `i_spy`, `tn_spy`, `audit_spy`, `spyglass`, `peek`, `peek_remote`, `logscope_flutter`, `logbook`, `logtap`, `logwire`, `debug_lens`, `remote_logger`, `remote_logging`, `network_inspector`, `logarte`. None is a PageSpy client.
- Outside pub.dev the name is used by:

  - an old GPL Perl tool on SourceForge that watches failed logins
  - an inactive npm package that views log files in a browser
  - a Ruby gem, `log_spy`

  None of these is a Flutter tool.

- Only the first real publish confirms a pub.dev name.

## 2. How the reference packages version and release

| Package        | Versions                                                                              | Pre-releases                                                 | Tooling                                                                                                                                                                                                                                                   |
| -------------- | ------------------------------------------------------------------------------------- | ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| talker         | All packages share one version (talker, talker_flutter, talker_dio_logger at 5.3.0)   | `5.0.0-dev.1` … `-dev.16`                                    | `packages/` monorepo, `examples/`, `docs/`, `.fvmrc`, Renovate, one CI workflow per package                                                                                                                                                               |
| dio            | Each package on its own (dio 5.11.1, dio_web_adapter 2.2.2, native_dio_adapter 1.8.0) | Old mixed forms (`4.0.0-beta7`, `-prev1`); stable only since | melos workspace (`analyze --fatal-infos`, format check, `publish-dry-run`, tests on VM and Chrome); `CHANGELOG.md` with `## Unreleased` on top and a migration guide; `+1` for docs-only fixes; publishing from an issue comment with a stored credential |
| sentry_flutter | Shared with `sentry`                                                                  | `10.8.0-beta.0` … `-beta.2` then `10.8.0`; `10.0.0-rc.0` …   | Clean semver pre-release names                                                                                                                                                                                                                            |

What LOGSPY takes:

- talker's shared version and repo layout
- dio's workspace scripts and changelog style
- Sentry's `-beta.N` / `-rc.N` names
- pub.dev's own automated publishing (GitHub OIDC, no stored token), instead of dio's stored credential

## 3. How other packages hook in

- **Sentry.**
  - On web it creates its own zone by default, and Sentry's docs say this can cause a zone mismatch when `ensureInitialized` runs before `SentryFlutter.init`.
  - sentry-dart issue #1943 reports that the web zone cannot be turned off.
  - On Flutter 3.3 and later, Sentry uses `PlatformDispatcher.onError`.
  - So LOGSPY must not call `ensureInitialized` itself, and must sit outside Sentry.
- **Talker.**
  - `Talker` takes one `TalkerObserver` (`observer`, or `configure(observer:)`), so replacing it would remove the app's own observer.
  - Talker also exposes `Stream<TalkerData> get stream`. LOGSPY listens there instead.
- **Dio.**
  - Interceptors run in order and can resolve or reject. A read-only interceptor that always calls `handler.next` is invisible to the others.
  - Adapters that don't use `dart:io` (`native_dio_adapter`, `cupertino_http`) are not seen by `HttpOverrides`.
- **Crashlytics.** The common one-liner `FlutterError.onError = FirebaseCrashlytics.instance.recordFlutterFatalError` replaces the handler without chaining, so a hook check is needed.

## Sources

- https://pub.dev/api/packages/talker, /dio, /sentry_flutter (version lists)
- https://github.com/cfug/dio (melos.yaml, pubspec.yaml, .github/workflows/publish.yml, dio/CHANGELOG.md)
- https://github.com/Frezyx/talker (repo layout, packages/talker/lib/src/talker.dart)
- https://docs.sentry.io/platforms/flutter/troubleshooting
- https://docs.sentry.io/platforms/dart/guides/flutter/usage/
- https://github.com/getsentry/sentry-dart/issues/1943
- https://sourceforge.net/projects/logspy/, https://socket.dev/npm/package/logspy
