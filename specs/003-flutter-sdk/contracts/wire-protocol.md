# Wire Protocol Contract (device side)

The Dart client must speak exactly this to the server. It is read from the browser SDK that the server ships (`public/page-spy/index.min.js`, `@huolala-tech/page-spy-browser` 2.x) and the backend pinned in `backend/go.mod` (`page-spy-api` v1.11.0). The server does not change. When the server or SDK version changes, check this file again.

`{api}` is the configured host and port without a scheme. The scheme pair is `https://` and `wss://` when `enableSSL` is true, otherwise `http://` and `ws://`.

## 1. Create a room

`POST {http}{api}/api/v1/room/create?name={name}&group={project}&title={title}`

Body (JSON text): `{"useSecret": bool, "secret": string}`

Response: `data.address` and `data.name`. The address is the room id used to join.

`name` is the device name the panel parses ([section 5](#5-device-name)).

## 2. Join the room

`GET {ws}{api}/api/v1/ws/room/join?address={address}&name=client:{randomId}&userId=Client&forceCreate=true&useSecret={bool}&secret={secret}`

`randomId` is a short random base-36 string.

## 3. Envelope

Every frame is one JSON text message `{ "type": string, "content": any }`.

### Device to server

| type             | content                                                           | When                                               |
| ---------------- | ----------------------------------------------------------------- | -------------------------------------------------- |
| `ping`           | `null`                                                            | 5 s after connecting and after each incoming frame |
| `updateRoomInfo` | `{ info: { name, group, tags: { title, name, group } } }`         | Right after connecting                             |
| `broadcast`      | `{ data: Message }`                                               | Every console, network, system or storage event    |
| `message`        | `{ data: Message, from: selfConnection, to: debuggerConnection }` | Replies to a panel request, and the buffer flush   |

`Message` is `{ role: "client", type: string, data: { id: randomId, ...payload } }`. Some replies omit `id`.

### Server to device

| type             | content                                 | Device does                                                                                  |
| ---------------- | --------------------------------------- | -------------------------------------------------------------------------------------------- |
| `connect`        | `{ selfConnection, roomConnections[] }` | Saves its own connection. The debugger is the entry with `userId == "Debugger"`.             |
| `join`           | `{ connection }`                        | When `userId == "Debugger"`: save it and send `client-info`.                                 |
| `leave`          | `{ connection }`                        | When `userId == "Debugger"`: forget it.                                                      |
| `message`        | `{ data: Message, from, to }`           | Only when `to.address` is its own address and `data.type` is one of the request types below. |
| `pong`           |                                         | Clears the pong timer. Any incoming frame also counts.                                       |
| `close`, `error` |                                         | Goes offline and retries.                                                                    |

## 4. Heartbeat and retry

- Ping 5 s after the last frame. If nothing arrives within another 5 s, go offline.
- Retry after 2 s, multiplying the wait by 1.5 each time, until the cap. Mobile apps also retry right away when the app returns to the foreground.
- Keep a bounded buffer of sent messages. On `debugger-online` with `data.latestId`, resend everything after that id (or the whole buffer when the id is unknown) as `message` frames to the requester.

## 5. Device name

The panel reads the OS and client type from the name (`src/utils/brand.ts`):

```text
{os}/{osVersion} logspy/{version}
```

- `os` is one of `android`, `ios`, `macos`, `windows` or `linux`.
- `version` is the package version, including any pre-release part (`1.0.0-beta.1`).
- On web, `os` comes from the browser's user agent.
- The panel needs a `logspy` client regex that also captures pre-release versions, and a Linux regex that matches `linux/` (Phase 1 of the plan).

## 6. Messages the device sends

| `type`        | Payload                                                             | Notes                                                                               |
| ------------- | ------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `client-info` | `{ sdk: "logspy", isDevTools: false, ua: name, plugins: string[] }` | Sent each time the debugger joins, before any flushed data.                         |
| `system`      | Device, OS, app and package versions, screen size, locale           | The panel's System view for LOGSPY reads this.                                      |
| `console`     | `{ logType, logs: Atom[], time, url }`                              | `logType` is `log`, `info`, `warn`, `error` or `debug`. `url` is the current route. |
| `network`     | One `RequestItem` per state change                                  | Fields below.                                                                       |
| `storage`     | `{ type: "AppStorage", action: "get", data: [{ name, value }] }`    | Reply to `refresh` with `storage`.                                                  |

`RequestItem` fields (same as the JS SDK):

- `id`, `method`, `url`, `requestType`
- `requestHeader`, `requestPayload`, `postData`, `withCredentials`
- `status`, `statusText`, `readyState`
- `response`, `responseReason`, `responseType`, `responseHeader`
- `startTime`, `endTime`, `costTime`, `lastEventId`

Rules:

- Headers are `[name, value]` pairs.
- `readyState` goes 1 (opened), 2 (headers received), 4 (done).
- A body over 2,097,152 bytes is replaced by `responseReason: "Exceed maximum limit"`.

## 7. Requests the device answers

| Request `type`                                           | Answer                                                               |
| -------------------------------------------------------- | -------------------------------------------------------------------- |
| `refresh` with `data` = `system`, `storage` or `console` | Send that data again                                                 |
| `debugger-online`                                        | Buffer flush ([section 4](#4-heartbeat-and-retry))                   |
| `atom-detail`, `atom-getter`                             | Phase 1: answer with an empty object. Lazy expansion may come later. |
| `debug`                                                  | Not supported. The panel hides the input for LOGSPY devices.         |
| `database-pagination`                                    | Not supported                                                        |

## 8. Recordings

Same as [002 recordings-api](../../002-spy-tobank-closeout/contracts/recordings-api.md):

- `POST /api/v1/log/upload` with a `log` JSON file.
- Item `data` is zlib-deflated and sent as a latin-1 string, or sent as a plain object.
- A final `meta` item ends the file.
