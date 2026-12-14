# Migrating appstudio-runtime from PageSpy to LOGSPY

This guide moves the Dart app `appstudio-runtime` (package `app_forge_client`) from the PageSpy browser SDK to LOGSPY.

> **This guide was written by reading that repo only. Nothing in it was changed, built, run or tested.** File paths and line numbers come from a read of the code on 2026-12-14 and may have moved. Every code block below is a proposal to apply by hand and then test.

## What the app has today

The app has remote debugging on **web only**. It loads the PageSpy JavaScript SDK from the debugger server at run time.

| Where                                          | What it does                                                                                                                                                                                                                                    |
| ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `lib/utils/web_debugger.dart`                  | Conditional export: `web_debugger_web.dart` on web, `web_debugger_stub.dart` elsewhere.                                                                                                                                                         |
| `lib/utils/web_debugger_web.dart`              | `initWebDebugger()`: adds a `<script>` for `web/client_logs.js`, then one for `https://<api>/page-spy/index.min.js`, then runs `new PageSpy({api, clientOrigin, project, title, enableSSL, lang: 'en'})` and publishes it as `window.$pageSpy`. |
| `lib/utils/web_debugger_stub.dart`             | Empty `initWebDebugger()`.                                                                                                                                                                                                                      |
| `lib/utils/build_env.dart`                     | `ENABLE_WEB_DEBUGGER` (default `false`), `WEB_DEBUGGER_API` (default `appstudio.arshamnovin.ir/spy-web`), `WEB_DEBUGGER_PROJECT` (default `app_forge_client`).                                                                                  |
| `lib/base/app_bootstrap.dart` (about line 450) | Calls `initWebDebugger()` inside `AppBootstrap.initialize` when not a test.                                                                                                                                                                     |
| `web/client_logs.js` (3,665 lines)             | A helper from `alisinaee/page-spy-web`: in-page log viewer, export and upload buttons added to the PageSpy dialog.                                                                                                                              |
| `web/app_sw.js` (line 32)                      | Lists `/client_logs.js` as a file the service worker revalidates.                                                                                                                                                                               |
| `.gitlab-ci.yml` (lines 131 to 133)            | Passes the three defines to the web release build (`flutter build web -t lib/main_runtime.dart --release`).                                                                                                                                     |
| `test/web_debugger_loader_test.dart`           | Tests the stub and checks that `web/client_logs.js` exists.                                                                                                                                                                                     |

Related code that **stays**:

- `lib/services/logger/talker.dart`: `talker = Talker(observer: TalkerJsForwarderObserver(), settings: TalkerSettings(useConsoleLogs: true))`.
- `lib/services/logger/app_logger.dart`: `AppLogger` sends everything to `talker`, but only when `SHOW_LOGS` is true.
- `lib/services/logger/config_dio_logger.dart`: adds `TalkerDioLogger` to Dio when `SHOW_LOGS` is true.
- `lib/services/logger/talker_js_forwarder_observer.dart`: dispatches a `app-forge:logs` browser event on web. I found no listener for that event in this repo.
- `lib/test_bridge/network_recorder_interceptor.dart`: the preview's own Studio network record. It is unrelated to PageSpy.

The app has three entry points:

| File                       | Harness                                       | Zone                                                                          |
| -------------------------- | --------------------------------------------- | ----------------------------------------------------------------------------- |
| `lib/main.dart`            | preview (web)                                 | `runZonedGuarded`                                                             |
| `lib/main_runtime.dart`    | runtime (web release build in CI, and native) | `runZonedGuarded`, with `WidgetsFlutterBinding.ensureInitialized()` inside it |
| `lib/main_tester_app.dart` | tester                                        | none; `ensureInitialized()` then `runApp`                                     |

One `Dio` is created in `AppBootstrap.initialize` (`lib/base/app_bootstrap.dart`, about line 504). `AppBootstrap.initialize` also sets `FlutterError.onError` and `PlatformDispatcher.instance.onError` (about lines 426 to 447) without chaining the old handlers. The router is built in the same file (about line 337) and `MaterialApp.router` has a `builder` (about line 835). Shell routes are built in `lib/models/app_routing_config.dart` (about line 161).

## What changes for you

| PageSpy today                                          | LOGSPY                                                                                                                                                |
| ------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| Web only.                                              | Web, Android, iOS, macOS, Windows, Linux.                                                                                                             |
| The SDK script is fetched from the server at run time. | LOGSPY is compiled into the app. The page does not load scripts from the debugger server.                                                             |
| Console, XHR and fetch are patched by the SDK.         | `print`, `debugPrint`, errors, and Dio requests (through `logspy_dio`) are recorded. Requests that do not go through Dio are **not** recorded on web. |
| In-page buttons from `client_logs.js`.                 | The floating LOGSPY button and the on-device viewer. Recordings with a required note.                                                                 |
| Off by default through `ENABLE_WEB_DEBUGGER`.          | Off by default. On only with `LOGSPY_ENABLED=true` and a `LOGSPY_SERVER`.                                                                             |

Requests made outside Dio stay invisible on web: `lib/utils/file_bytes/file_bytes_web.dart`, the audio actions and `flutter_pdfview` use the browser directly, and `config_ssl_pinning.dart` uses `HttpClient` on native.

## Steps

### 1. Server

Keep the current server for now. It speaks the same protocol. For the LOGSPY device type, icon and System tab, move to the LOGSPY image when you can:

```bash
docker run -d --restart=always -p 6752:6752 --name logspy ghcr.io/alisinaee/logspy-server:latest
```

The current address `appstudio.arshamnovin.ir/spy-web` has a path prefix. LOGSPY builds its URLs as `{scheme}://{server}/api/v1/...` and keeps the prefix, so `LOGSPY_SERVER=appstudio.arshamnovin.ir/spy-web` is the expected value. `dart run logspy:doctor --server appstudio.arshamnovin.ir/spy-web --ssl` checks the server through the prefix.

### 2. Add the packages

In the `appstudio-runtime` folder:

```bash
flutter pub add logspy logspy_dio logspy_talker
```

The app already has `dio ^5.9.0` and `talker ^5.1.20`. `logspy_dio` accepts Dio 5.4 up to 6, and `logspy_talker` accepts Talker 4 up to 6. LOGSPY needs Flutter 3.27 or later and Dart 3.6 or later. The app uses Dart `^3.9.2`.

All three share one version. During the beta pub picks the newest beta. If you write the versions by hand, use the same one:

```yaml
dependencies:
  logspy: ^1.0.0-beta.1
  logspy_dio: ^1.0.0-beta.1
  logspy_talker: ^1.0.0-beta.1
```

### 3. Start LOGSPY in the three entry points

LOGSPY must be outermost. The app already has its own zone in `main.dart` and `main_runtime.dart`, so use `init` and merge `LogSpy.zoneSpecification`.

`lib/main.dart`, before:

```dart
void main() async {
  runZonedGuarded<void>(
    () async {
      await AppBootstrap.run(harness: AppHarness.preview);
    },
    (error, stack) {
      AppLogger.e(error.toString(), tag: 'zone', error: error, stackTrace: stack);
    },
  );
}
```

After:

```dart
import 'package:logspy/logspy.dart';

void main() async {
  LogSpy.init();
  runZonedGuarded<void>(
    () async {
      await AppBootstrap.run(harness: AppHarness.preview);
    },
    (error, stack) {
      AppLogger.e(error.toString(), tag: 'zone', error: error, stackTrace: stack);
    },
    zoneSpecification: LogSpy.zoneSpecification,
  );
}
```

`lib/main_runtime.dart` gets the same two changes: `LogSpy.init();` as the first line of `main`, and `zoneSpecification: LogSpy.zoneSpecification` as the last argument of `runZonedGuarded`. Leave the `ensureInitialized()` call where it is. It is inside the zone, next to `runApp`, which is what Flutter wants, and LOGSPY does not call it.

`lib/main_tester_app.dart` has no zone, so use `run`:

```dart
import 'package:logspy/logspy.dart';

Future<void> main() => LogSpy.run(() async {
      WidgetsFlutterBinding.ensureInitialized();
      await Hive.initFlutter();
      await Hive.openBox<String>('urls');
      // ... the rest of the existing body, unchanged, ending with runApp(...)
    });
```

`LogSpy.zoneSpecification` is `null` when LOGSPY is off, so the web release build behaves as before when the flags are missing.

### 4. `lib/base/app_bootstrap.dart`

**4a. Chain the error handlers.** The app sets `FlutterError.onError` and `PlatformDispatcher.instance.onError` without calling the old handlers. That replaces LOGSPY's hooks. LOGSPY wraps them again after the first frame and five seconds later, but errors before that are lost. Chain them instead.

Before (about lines 425 to 447):

```dart
if (!isTest) {
  WidgetsFlutterBinding.ensureInitialized();
  FlutterError.onError = (FlutterErrorDetails details) {
    AppLogger.e(
      details.exceptionAsString(),
      tag: 'flutter',
      error: details.exception,
      stackTrace: details.stack,
    );
    FlutterError.presentError(details);
  };
  PlatformDispatcher.instance.onError = (Object error, StackTrace stack) {
    AppLogger.e(error.toString(), tag: 'platform', error: error, stackTrace: stack);
    return true;
  };
}
```

After:

```dart
if (!isTest) {
  WidgetsFlutterBinding.ensureInitialized();
  final previousFlutterOnError = FlutterError.onError;
  FlutterError.onError = (FlutterErrorDetails details) {
    AppLogger.e(
      details.exceptionAsString(),
      tag: 'flutter',
      error: details.exception,
      stackTrace: details.stack,
    );
    // LOGSPY's handler (or the default one) shows the error as before.
    (previousFlutterOnError ?? FlutterError.presentError)(details);
  };
  final previousPlatformOnError = PlatformDispatcher.instance.onError;
  PlatformDispatcher.instance.onError = (Object error, StackTrace stack) {
    previousPlatformOnError?.call(error, stack);
    AppLogger.e(error.toString(), tag: 'platform', error: error, stackTrace: stack);
    return true;
  };
}
```

The default value of `FlutterError.onError` is `FlutterError.presentError`, so with LOGSPY off the behaviour is the same as before.

**4b. Remove PageSpy.** Delete the import at about line 59 and the call at about line 450:

```dart
import 'package:app_forge_client/utils/web_debugger.dart';   // delete

if (!isTest) {
  initWebDebugger();                                          // delete this line
  await Hive.initFlutter();
}
```

**4c. Dio.** Add the interceptor last, after `TokenRefreshInterceptor` (about line 538):

```dart
import 'package:logspy_dio/logspy_dio.dart';

dio.interceptors.add(
  TokenRefreshInterceptor(
    authenticationProvider: authenticationProvider,
    dio: dio,
    navigatorKey: rootNavigatorKey,
    metadataProvider: metadataProvider,
  ),
);
dio.interceptors.add(LogSpyDioInterceptor()); // last, so it sees the final request
```

It then runs after the SSL pinning setup, `ConfigServiceInterceptor`, the mock and preview interceptors and the token refresh, so it records the request as it leaves the app.

**4d. Router.** Add the observer to the root router (about line 337):

```dart
import 'package:logspy/logspy.dart';

observers: [
  TalkerRouteObserver(talker),
  LifecycleRouteObserver(),
  LogSpy.navigatorObserver,
  if (harness == AppHarness.preview) ...[
    storeLoggerRouteObserver,
    if (kIsWeb) RouteHistoryObserver(),
  ],
  ...?extraObservers,
],
```

The app also builds `ShellRoute`s in `lib/models/app_routing_config.dart` (about line 161). A shell route has its own navigator and needs its own observer:

```dart
return ShellRoute(
  observers: [LogSpy.createNavigatorObserver()],
  builder: (BuildContext context, GoRouterState state, Widget child) =>
      shellBuilder(context, state, this, child),
  routes: children,
);
```

**4e. The overlay.** `MaterialApp.router` already has a `builder` (about line 835). Wrap it so LOGSPY sits on top:

```dart
return MaterialApp.router(
  // ...
  builder: LogSpy.wrapBuilder((context, child) {
    Widget host = AppOverlayHost(
      child: TalkerOverlay(
        talker: talker,
        child: child ?? const SizedBox(),
      ),
    );
    // ... the rest of the existing builder, unchanged ...
  }),
);
```

`LogSpy.wrapBuilder` takes a function with the same shape as `MaterialApp.builder`. The overlay then covers the whole window, outside `PhoneColumn`. If you want the LOGSPY button inside the phone column on web, call `LogSpy.overlay(context, child)` inside the builder, around `host`, instead. I did not test either placement. `TalkerOverlay` also has a draggable bubble, so the two buttons may overlap. Move one of them, or keep `SHOW_LOGS` off in builds where you use LOGSPY.

### 5. Talker

`lib/services/logger/talker.dart` stays as it is, including the `TalkerJsForwarderObserver`. LOGSPY listens to `talker.stream` and does not take the observer's place. Attach the existing `talker` once, in `AppBootstrap.initialize`, inside the `if (!isTest)` block, after `WidgetsFlutterBinding.ensureInitialized()`:

```dart
import 'package:logspy_talker/logspy_talker.dart';

// ...
if (!isTest) {
  WidgetsFlutterBinding.ensureInitialized();
  LogSpyTalker.attach(talker);
  // ... the error handlers from step 4a
}
```

`useConsoleLogs: true` makes Talker print every line too. LOGSPY drops that printed copy, so each line appears once. `TalkerDioLogger` and `TalkerRouteObserver` log through the same `talker`, so they arrive in LOGSPY as well.

Remember that `AppLogger` sends nothing to `talker` unless `SHOW_LOGS=true`. With `SHOW_LOGS` off, app logs and the Dio logger stay silent, and LOGSPY still gets raw `print` output, errors, requests and routes.

### 6. Delete the PageSpy code

Delete these files:

- `lib/utils/web_debugger.dart`
- `lib/utils/web_debugger_web.dart`
- `lib/utils/web_debugger_stub.dart`
- `web/client_logs.js`
- `test/web_debugger_loader_test.dart`

Edit these:

- `lib/utils/build_env.dart`: remove `enableWebDebugger`, `webDebuggerApi` and `webDebuggerProject`.
- `web/app_sw.js`: remove the line `/^\/client_logs\.js$/,` from the `REVALIDATE` list (line 32).
- Keep `package:web` in `pubspec.yaml`. Other files use it.
- Keep `lib/utils/browser_event.dart` and `browser_event_stub.dart`. `NetworkRecorderInterceptor` and the Talker forwarder use them.

`web/index.html` does not mention `client_logs.js` or PageSpy, so it needs no change.

### 7. Flags and CI

| Old                    | New              | Notes                                                                                                                                                           |
| ---------------------- | ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ENABLE_WEB_DEBUGGER`  | `LOGSPY_ENABLED` | `true` or `false`.                                                                                                                                              |
| `WEB_DEBUGGER_API`     | `LOGSPY_SERVER`  | `host[:port][/path]`, no scheme. For the current server: `appstudio.arshamnovin.ir/spy-web`. There is no built-in default in LOGSPY, so CI must always pass it. |
| `WEB_DEBUGGER_PROJECT` | `LOGSPY_PROJECT` | The old default was `app_forge_client`. LOGSPY's default is `default`, so set this to keep your devices grouped.                                                |
| none                   | `LOGSPY_SSL`     | Optional. On web, LOGSPY picks `https` when the page is `https`. Set `true` for native builds that talk to an `https` server.                                   |

`.gitlab-ci.yml`, before (lines 131 to 133):

```yaml
--dart-define=ENABLE_WEB_DEBUGGER="$ENABLE_WEB_DEBUGGER" \
--dart-define=WEB_DEBUGGER_API="$WEB_DEBUGGER_API" \
--dart-define=WEB_DEBUGGER_PROJECT="$WEB_DEBUGGER_PROJECT"
```

After:

```yaml
--dart-define=LOGSPY_ENABLED="$LOGSPY_ENABLED" \
--dart-define=LOGSPY_SERVER="$LOGSPY_SERVER" \
--dart-define=LOGSPY_PROJECT="$LOGSPY_PROJECT"
```

The three CI/CD variables are set in GitLab, not in the repo. Add `LOGSPY_ENABLED`, `LOGSPY_SERVER` and `LOGSPY_PROJECT` there, and remove the old three once the new pipeline works. An empty `LOGSPY_ENABLED` is the same as `false`, so a pipeline without the variables builds with LOGSPY off.

The preview build script `scripts/build_preview.sh` does not pass the old flags, so it needs no change. Add the LOGSPY flags to it only if you want preview builds to report.

For local runs, keep a file such as `config/logspy.json` out of git:

```json
{
  "LOGSPY_ENABLED": true,
  "LOGSPY_SERVER": "192.168.1.20:6752",
  "LOGSPY_PROJECT": "app_forge_client"
}
```

```bash
flutter run -d chrome -t lib/main.dart --dart-define-from-file=config/logspy.json
```

### 8. Native platforms (optional)

The app has `android/` and `ios/` folders. LOGSPY does nothing there without the flags, but you need the platform edits before a native debug build can connect. Preview what `setup` would change before you let it write:

```bash
dart run logspy:setup --check
```

Then apply it, and read the diff in git:

```bash
dart run logspy:setup --yes --server 192.168.1.20:6752
```

For this app, review these two points:

- Android cleartext is added to the debug and profile manifests only.
- On iOS, `Info.plist` is shared by release builds. `NSAllowsLocalNetworking` stays in release. If you pass a named host over plain `http`, the per-host exception ships too. Use an `https` server for iOS, or leave iOS alone.

Skip this step if you only want web, which is what the app has today.

### 9. Check

```bash
flutter pub get
dart format lib test
flutter analyze
flutter test
flutter run -d chrome -t lib/main.dart \
  --dart-define=LOGSPY_ENABLED=true \
  --dart-define=LOGSPY_SERVER=192.168.1.20:6752 \
  --dart-define=LOGSPY_PROJECT=app_forge_client
```

In the browser: the `LS` button should appear with a green dot. Open the panel, pick the device and check that console lines, a Dio request and a route change show up.

Also build the production target once with LOGSPY off, as CI does, and check that the app starts the same as before:

```bash
flutter build web -t lib/main_runtime.dart --release --no-web-resources-cdn
```

## Things to watch

- **Banking data.** Bodies and URLs are not redacted. The app sends card PINs (RSA-encrypted), refresh tokens and identity calls through Dio, and the old SDK saw them too. Skip them:

  ```dart
  LogSpy.init(
    config: LogSpyConfig.fromEnvironment(
      capture: const LogSpyCapture(
        ignoreUrls: ['/identity/', '/refresh'],
      ),
    ),
  );
  ```

  Use the same `config` in the `main_tester_app.dart` call. Call `LogSpy.pause()` and `LogSpy.resume()` around card entry. See [Security](https://github.com/alisinaee/logspy/blob/main/docs/security.md).

- **Release builds.** Do not set the LOGSPY variables for store or production builds. The web build in CI is `--release`, so check which GitLab variables are set on which pipelines.
- **Zone.** Keep `WidgetsFlutterBinding.ensureInitialized()` and `runApp` in the same zone. Do not call `ensureInitialized()` before `runZonedGuarded` in `main_runtime.dart`.
- **Time zone.** For Tehran time in the viewer and in recordings, pass `timeZone: const LogSpyTimeZone.fixed(Duration(hours: 3, minutes: 30), 'IRST')` to `LogSpyConfig.fromEnvironment`.
- **Old recordings.** Recordings uploaded with the PageSpy helper stay on the server and open in the panel as before.

## Roll back

LOGSPY is off without its flags, so the quickest rollback is to leave the three variables unset. To remove the code: revert the commit. The old PageSpy files live in git history.
