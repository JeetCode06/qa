# API reference

Quiz Arena's real-time protocol runs over Socket.IO (WebSocket transport, with long-polling as Socket.IO's fallback). Event names follow `<domain>:<action>`. The source of truth is [`shared/src/events.ts`](../shared/src/events.ts): the server and the client are both compiled against it.

The server validates every payload at runtime too. Events that take an acknowledgement (**ack**) reply with:

```ts
{ ok: true, ...data } | { ok: false, error: string }   // error is shown to the user as-is
```

## Client → server

### Rooms

| Event | Payload | Ack | Who |
| --- | --- | --- | --- |
| `room:create` | `{ nickname, password? }` | `{ playerId, token, state }` | anyone; becomes host |
| `room:join` | `{ nickname, code, spectate?, password? }` | `{ playerId, token, state }`, or `{ ok: false, needsPassword: true }` | anyone |
| `room:rejoin` | `{ code, token }` | `{ playerId, token, state }` | the seat's owner, after a refresh or reconnect |
| `room:leave` | – | – | member |
| `room:setRole` | `"player" \| "spectator"` | `{}` | member (not the host) |
| `room:kick` | `playerId` | – | host |
| `room:transferHost` | `playerId` | – | host, between games only |
| `room:setPassword` | `password` (empty removes it) | `{}` | host |

`token` is a secret that proves seat ownership. It is sent only to its owner and never appears in broadcast state.

### Quiz and game

| Event | Payload | Ack | Who |
| --- | --- | --- | --- |
| `quiz:set` | `{ title, questions: Question[] }` | `{ questionCount }` | host, in the lobby |
| `game:updateSettings` | `Partial<{ isPublic, speedScoring, revealTimeSec, leaderboardTimeSec }>` | – | host, in the lobby |
| `game:start` | – | `{}` | host; also "play again" after a game |
| `game:answer` | `{ questionIndex, choices: number[] }` | `{}` | players, once per question |
| `game:pause` / `game:resume` | – | – | host |
| `game:skip` | – | – | host: closes the question, or moves on from the answer or standings |
| `game:end` | – | – | host: final standings now |
| `game:returnToLobby` | – | – | host, after a game |

A `Question` is `{ kind: "single" | "multiple" | "truefalse", text, options: string[], correct: number[], timeLimitSec, imageUrl? }`. Rules (shared by editor and server): 2–4 different options, exactly one correct answer except for "multiple", a time limit from `5, 10, 15, 20, 30, 45, 60, 90` seconds, an https image link, at most 50 questions.

## Server → client

| Event | Payload | Sent to |
| --- | --- | --- |
| `room:state` | `RoomState`: members, host, password flag and `game` | everyone in the room, after every change |
| `room:notice` | `{ text, tone }`, e.g. "Ann joined." | everyone in the room |
| `room:removed` | `"kicked" \| "replaced"` | the removed client |
| `rooms:public` | public room summaries | clients on the home screen |
| `game:you` | `{ questionIndex, answer, result }` | one player: their own answer, and their result after the reveal |
| `game:host` | `{ questionIndex, correct, liveCounts }` | the host only |

`game` in `RoomState` holds the phase, the current question **without its answer**, who has answered (not what), and, only at the reveal, the correct options and how many picked each. At game over it also holds `report`: per question, how many could answer, answered and got it right, the average answer time and the fastest right answer, plus the overall accuracy, the hardest and easiest questions and the quickest right answer. `phaseEndsIn` is the milliseconds left as measured on the server; clients count down from when they receive it.

## HTTP

| Route | Returns |
| --- | --- |
| `GET /health` | `{ ok, uptime, rooms, storage }` |
| `GET /api/leaderboard?limit=1..50` | `{ entries: [{ rank, nickname, gamesPlayed, wins, totalScore, bestScore, accuracy }] }` |
| `GET /api/games/recent` | `{ games: [{ quizTitle, questionCount, playerCount, winner, winnerScore, finishedAt }] }` |
| anything else | the built client (`index.html` for app routes) |
