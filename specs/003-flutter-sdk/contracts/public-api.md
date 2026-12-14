# Public API Contract: LOGSPY

This is the target for `1.0.0-beta.1`. Names may change during beta; any change goes in the changelog.

## Turn it on

The fastest path is three steps, with no code change between debug and release builds:

```bash
flutter pub add logspy
dart run logspy:setup
flutter run --dart-define=LOGSPY_ENABLED=true --dart-define=LOGSPY_SERVER=192.168.1.4:6752 --dart-define=LOGSPY_PROJECT=my-app
```

```dart
void main() => LogSpy.run(() => runApp(const MyApp()));

MaterialApp(
  builder: LogSpy.overlay,                       // float button + on-device viewer
  navigatorObservers: [LogSpy.navigatorObserver], // routes
);
```

`LogSpy.run` reads the `LOGSPY_*` flags. When `LOGSPY_ENABLED` is not `true`, it calls the body and does nothing else.

## Build flags

| Flag             | Default                                 | Meaning                              |
| ---------------- | --------------------------------------- | ------------------------------------ |
| `LOGSPY_ENABLED` | `false`                                 | Turns everything on                  |
| `LOGSPY_SERVER`  | none                                    | `host[:port]`, no scheme             |
| `LOGSPY_PROJECT` | `default`                               | Groups devices in the panel          |
| `LOGSPY_SSL`     | `true` on https web pages, else `false` | `https`/`wss` instead of `http`/`ws` |
| `LOGSPY_SECRET`  | none                                    | Room secret                          |
| `LOGSPY_TITLE`   | app name                                | Label shown in the room list         |

## Config in code

For apps that build config at runtime:

```dart
LogSpy.run(
  () => runApp(const MyApp()),
  config: LogSpyConfig(
    enabled: kDebugMode || isInternalBuild,
    server: 'logspy.example.com',
    project: 'app-studio',
    ssl: true,
    title: 'App Studio',
    timeZone: LogSpyTimeZone.tehran,      // default: device local time
    theme: LogSpyTheme.dark(accent: Color(0xFFE10613)),
    capture: LogSpyCapture(
      print: true,
      debugPrint: true,
      errors: true,
      network: true,
      redactHeaders: {'authorization', 'cookie', 'x-api-key'},
      maxBodyBytes: 2 * 1024 * 1024,
    ),
  ),
);
```

## Order with other packages

```dart
// Sentry: LOGSPY outermost.
void main() => LogSpy.run(() => SentryFlutter.init(
      (o) => o.dsn = '...',
      appRunner: () => runApp(const MyApp()),
    ));

// An app that already runs its own zone.
void main() {
  LogSpy.init();
  runZonedGuarded(
    () => runApp(const MyApp()),
    onError,
    zoneSpecification: LogSpy.zoneSpecification,
  );
}

// MaterialApp.builder already used.
MaterialApp(builder: LogSpy.wrapBuilder((context, child) => MyShell(child: child!)));
```

## Add-ons

```dart
// logspy_dio: add last so it sees the final request.
dio.interceptors.add(LogSpyDioInterceptor());

// package:http, in core.
final client = LogSpyHttpClient(http.Client());

// logspy_talker: listens to talker.stream and keeps the app's observer.
LogSpyTalker.attach(talker);

// Direct logs.
LogSpy.log('Payment retry', level: LogSpyLevel.warn, data: {'attempt': 2});
```

## Runtime controls

| Member                                                             | Use                                                                 |
| ------------------------------------------------------------------ | ------------------------------------------------------------------- |
| `LogSpy.isEnabled`, `LogSpy.isConnected` (`ValueListenable<bool>`) | Show state in the app's own debug menu                              |
| `LogSpy.openViewer()`                                              | Open the on-device viewer from code                                 |
| `LogSpy.debugLink`                                                 | The panel link for this device, for bug reports or Sentry tags      |
| `LogSpy.pause()`, `LogSpy.resume()`                                | Stop and restart capture, for example on a screen with card numbers |
| `LogSpy.version`                                                   | Package version                                                     |

## Commands

| Command                  | What it does                                                                                                                     |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------- |
| `dart run logspy:setup`  | Adds the platform settings below. Shows each change and asks first; `--yes` skips the question, `--check` only reports (for CI). |
| `dart run logspy:doctor` | Checks the flags, the server, the WebSocket upgrade and CORS for web. Prints what to fix.                                        |

`setup` changes per platform:

| Platform            | Change                                                                                                                                       |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Android             | `INTERNET` permission in the main manifest; a network security config allowing cleartext only for the LOGSPY host, in debug and profile only |
| iOS                 | `NSLocalNetworkUsageDescription`; an App Transport Security exception for the LOGSPY host only when it is plain `http`                       |
| macOS               | `com.apple.security.network.client` in `DebugProfile.entitlements` and `Release.entitlements`                                                |
| Web, Windows, Linux | Nothing                                                                                                                                      |

## Guarantees

These are tested in CI ([plan: Working with other packages](../plan.md#working-with-other-packages)):

- Turned off, LOGSPY adds no hooks, no socket and no widgets.
- Every hook chains to the one that was there before.
- LOGSPY never throws into the app and never reports its own failures to the app's error handlers.
- The Dio interceptor never changes a request or response.
- Each network request shows once.
