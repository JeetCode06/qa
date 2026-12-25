# Quiz Arena

[![tests](https://github.com/JeetCode06/qa/actions/workflows/test.yml/badge.svg)](https://github.com/JeetCode06/qa/actions/workflows/test.yml)

A real-time multiplayer quiz platform. A host builds a quiz, shares a 6-character room code, and runs the game; players answer on their own devices against a synced countdown, with scores and a live leaderboard updated over WebSockets. Built for the CSEA Inductions 2026 web development task (Real-Time Multiplayer Quiz Platform, advanced).

**Live:** https://quiz-arena-9k3k.onrender.com (free tier: the first visit after a quiet spell can take up to a minute)

## How a game works

1. **Host** enters a nickname and presses *Host a quiz*. A room is created with a code such as `K7MQ2X`, and the quiz editor opens (a sample quiz is preloaded).
2. **Players** join with the code or the invite link. Spectators can *Watch* instead.
3. The host presses *Start*. Everyone gets a 3-second "get ready", then each question appears **for everyone at the same moment** with a countdown.
4. Players answer once. As soon as everyone has answered, or time runs out, the correct answer is revealed with how many picked each option, then the standings.
5. After the last question: the winner, the final standings and a question-by-question report. The result is saved to the all-time leaderboard and the recent games list.

## Requirements → where they are

| Tasklist requirement | How it's done |
| --- | --- |
| Create and join rooms with unique codes; many rooms at once | `RoomManager` (`server/src/rooms.ts`) keeps every room in a `Map` keyed by code. Codes are 6 characters from a 31-letter alphabet without look-alikes (0/O, 1/I/L): about 887 million combinations, regenerated on the rare collision |
| WebSocket backend | Socket.IO on Node (`server/src/index.ts`). Every event name and payload is typed once in `shared/src/events.ts` and checked by the compiler on both sides |
| Host dashboard: create MCQs, set timers, start/end | The quiz editor (`client/src/views/editor.ts`): add, edit, reorder and delete questions, per-question time limits, import/export JSON. Host controls during a game: pause, resume, skip, end |
| Questions shown simultaneously with a synced countdown | The server owns the timer. Each `room:state` carries `phaseEndsIn` (milliseconds left as measured by the server), and clients count down from when they receive it, so device clocks don't matter |
| Validate answers on the server; one answer per question | `QuizGame.submitAnswer` (`server/src/game/game.ts`) checks the phase, the question number, the deadline, the player's role, the answer's shape, and that it's their first answer |
| Score by correctness and response time | 500–1000 points for a correct answer depending on time left, plus a streak bonus (`server/src/game/scoring.ts`). Time is measured on the server |
| Live leaderboard | The players panel shows ranks, scores and who has answered, updating on every event; standings are shown between questions |
| Disconnects and reconnects | A dropped player's seat, score and answer are held for 30 s. The client reconnects automatically and reclaims the seat with a secret token. A brief drop doesn't close the question on them |

### Brownie points

| Brownie point | Status |
| --- | --- |
| Spectator mode | ✅ Join or switch to *Watch*; spectators see everything but can't answer |
| Private and public rooms with password protection | ✅ Public rooms are listed on the home screen; any room can have a password (stored as a salted scrypt hash, compared in constant time) |
| Different question formats: multiple-select, true/false, image-based | ✅ All three: "Multiple choice", "Pick several" (must pick exactly the correct set), "True or false", and an optional https image on any question |
| Quiz history, player statistics, analytics | ✅ Finished games are saved (PostgreSQL in production, SQLite locally). The home screen shows the all-time leaderboard (wins, accuracy, total points) and recent games. After every game, everyone sees a report on each question: how many got it right, the average answer time and the fastest right answer, plus the hardest and easiest questions (`server/src/game/report.ts`) |
| Animations and indicators showing who has answered | ✅ A filled-in bubble appears next to each player the moment they answer. Picked answers fill in like pencil, a red pen circles the right answer at the reveal, and scores bump when they change. Motion is turned off for people who prefer reduced motion |
| Host controls: pause, resume, skip, remove participants | ✅ All of them. Pausing stops the clock exactly; resuming gives back the time that was left |
| Redis session management for horizontal scaling | ❌ Not done: one instance keeps rooms in memory. See *Scaling* below for how it would work |
| Dockerfile and docker-compose.yml | ✅ `docker compose up --build` runs the app with PostgreSQL |

## Architecture

```
 Browser (host / players / spectators)          Node server (one process)
 ┌─────────────────────────────┐   WebSocket   ┌───────────────────────────────────────┐
 │ Vite + vanilla TypeScript   │ ◄──────────► │ Socket.IO handlers (validate, authorise) │
 │ views: lobby, editor, stage │  room:state   │        │                                │
 │ socket.io-client            │  game:you     │   RoomManager ── QuizGame (per room)   │
 └─────────────────────────────┘  game:host    │   state machine + timers + scoring     │
          │  HTTP                              │        │                                │
          └──────────────────────────────────► │ HTTP: built client, /api/leaderboard,  │
                                               │ /api/games/recent, /health             │
                                               │        │                                │
                                               │ GameStore: PostgreSQL │ SQLite │ memory │
                                               └───────────────────────────────────────┘
```

- **One shared contract.** `shared/` holds the event types, quiz validation and constants used by both the server and the client. The editor validates a quiz with the same `parseQuiz` the server runs, and the server always runs it again: the client can't be trusted.
- **The server is the source of truth.** It owns the phase, the current question, every answer, the scores and the timers. The game is a state machine: `lobby → starting → question → reveal → leaderboard → … → gameOver`.
- **Nobody learns the answer early.** The public state never contains the correct answer while a question is open. Each player gets their own answer and result in a private `game:you` event; only the host gets the answer and live counts (`game:host`).
- **One service.** In production the game server also serves the built client, so the page and the WebSocket share an origin: no CORS to configure. In development, Vite proxies `/socket.io` and `/api` to the server for the same reason.

The event reference is in [`docs/api.md`](docs/api.md).

## Scoring

| Situation | Points |
| --- | --- |
| Correct, speed scoring on | 500 + 500 × (time left ÷ time limit), so 1000 if instant, 500 on the buzzer |
| Correct, speed scoring off | 1000 |
| Streak bonus | +100 for each correct answer in a row after the first, up to +500 |
| Wrong, partly right on "pick several", or no answer | 0, and the streak resets |

## Security and fairness

- Every socket payload is validated on the server; unknown fields are ignored and malformed values refused.
- Answers are checked against the server's clock, so a modified client can't answer late or claim to be faster.
- Host-only actions (load quiz, start, pause, skip, end, kick, settings) are checked against the room's host on every event. The host role can't be handed over mid-game, because the new host would see the answers.
- Per-socket token-bucket rate limits per category (answers, host controls, quiz uploads, room actions); a socket that keeps hitting them is disconnected. Room joins are limited to about one every two seconds after a short burst, which also slows password guessing.
- Room passwords are hashed with scrypt and a random salt, never stored or broadcast as text.
- Seat tokens are 144-bit random secrets sent only to their owner.
- Nicknames go through a profanity filter. All text is rendered with `textContent`, never `innerHTML`, so a quiz can't inject markup.
- Pages are served with a strict Content-Security-Policy (only same-origin scripts, styles, fonts and connections; question images from https), plus `nosniff`, `no-referrer` and `X-Frame-Options: DENY`. Static file paths are normalised so they can't escape the build folder.
- Database queries use parameters, never string concatenation.

## Run locally

Needs Node.js 22.13 or newer (for the built-in SQLite module used for local game history).

```bash
npm install
cp server/.env.example server/.env    # Windows: copy server\.env.example server\.env
npm run dev                           # server on :3001, app on http://localhost:5173
```

Open http://localhost:5173 in two or three browser windows (or a phone on the same Wi-Fi, using your computer's IP) to play against yourself.

With Docker instead: `docker compose up --build`, then open http://localhost:3001.

| Script | What it does |
| --- | --- |
| `npm run dev` | Server with auto-restart, plus the Vite dev server |
| `npm test` | All server tests, including a game played over real sockets |
| `npm run typecheck` | Type-checks the server and the client |
| `npm run build` | Production builds (`server/dist`, `client/dist`) |
| `npm start` | Runs the built server, which also serves the built client |

## Tests

`npm test` runs 85 tests with Node's built-in test runner:

- **Quiz engine:** answers once only, host and spectators can't answer, late answers refused, the question closes when everyone has answered, scoring and streaks, pause and resume keep the exact time, skip and end, a dropped connection doesn't close a question, and the post-game report.
- **Integration:** starts the real server and plays a whole game with four Socket.IO clients: cheating attempts, a player dropping mid-question and reclaiming their seat, pause, and the result reaching the leaderboard API. Password rooms too.
- Quiz validation, rooms and passwords, rate limits, the profanity filter, and every storage backend (PostgreSQL when `TEST_DATABASE_URL` is set). GitHub Actions runs all of it on every push.

## Deploy (Render)

Create a **Blueprint** from this repository (it reads `render.yaml`), or a Web Service with:

- **Build command:** `npm ci --include=dev && npm run build`
- **Start command:** `npm start`
- **Environment:** `DATABASE_URL` = a PostgreSQL connection string (for example Neon). Without it, history goes to SQLite on Render's temporary disk and is lost on each deploy.

## Scaling

Rooms live in one process's memory, which keeps the game logic simple and fast. To run several instances: put Socket.IO's Redis adapter between them so broadcasts reach sockets on other instances, keep room state in Redis (or route every member of a room to the same instance with sticky sessions keyed by room code), run each room's timers on exactly one instance, and share the rate-limit counters.

## Limitations

- A server restart (such as a deploy) ends games in progress; finished games are already saved.
- Response time includes each player's network delay to the server.
- The leaderboard groups players by nickname; there are no accounts.
