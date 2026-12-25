# Architecture

This document describes the system as it is now, with M1–M7, G1 (Redis scaling across several API processes), G2 (AI innings summaries), the persistent application shell, wicket alerts and the installable app with an offline scorecard, and the reasons behind its main decisions. It describes what is built. Where it recommends something that is not built, it says so, as in [Scaling limits and trade-offs](#scaling-limits-and-trade-offs).

## Overview

```mermaid
flowchart LR
  Browser["Browser<br/>React client"] -->|"/api, /ws"| Proxy["Same-origin proxy<br/>(Vite in development)"]
  Proxy --> API["NestJS API"]
  Proxy <--> Live["Live updates"]
  Proxy -->|"/api, /ws, to any process"| Peers["Other API processes<br/>(optional, the same modules)"]
  subgraph Server["API process: one of one or more"]
    API
    Live
    Simulator["Simulator"]
    Scoring["Scoring engine"]
    Predictions["Predictions"]
    Chat["Fan chat"]
    Moderation["Moderation"]
    Commentary["Commentary worker"]
    Summaries["Innings summary worker"]
    Ask["Ask the Match"]
    Alerts["Wicket alert worker"]
  end
  API --> Scoring
  Simulator --> Scoring
  API --> Predictions
  API --> Chat
  Chat --> Moderation
  Moderation -->|"HTTPS, groq-sdk"| Groq["Groq<br/>safety model"]
  Commentary -->|"HTTPS, groq-sdk"| GroqLM["Groq<br/>language models"]
  Ask -->|"HTTPS, groq-sdk"| GroqLM
  API --> Ask
  Ask -->|TypeORM| DB
  Commentary -->|"jobs and lines"| DB
  Commentary -.->|"match has changed"| Live
  Summaries -->|"HTTPS, groq-sdk"| GroqLM
  Summaries -->|"jobs and summaries"| DB
  Summaries -.->|"match has changed"| Live
  Alerts -->|"alerts and subscriptions"| DB
  Alerts -->|"Web Push, VAPID"| Push["Browser push services"]
  Push -.->|"notification"| Browser
  Chat -->|TypeORM| DB
  Chat -.->|"match has changed"| Live
  Scoring -->|"locks and scores"| Predictions
  API -->|TypeORM| DB[("PostgreSQL")]
  Simulator -->|TypeORM| DB
  Predictions -->|TypeORM| DB
  Simulator -.->|"match has changed"| Live
  Predictions -.->|"match has changed"| Live
  Live -->|TypeORM| DB
  Live <-.->|"change notices"| Redis[("Redis pub/sub, optional<br/>Socket.IO Redis adapter")]
  Redis <-.->|"change notices"| Peers
  Peers -->|TypeORM| DB
  Shared["packages/shared<br/>API contracts"] -.-> Browser
  Shared -.-> API
```

**One process or several.** Every API process runs the same modules, shown here for one of them. Any number of them can run against one PostgreSQL database, behind a proxy that may send each request and each connection to any of them. They agree through PostgreSQL: a lease decides which one bowls, and AI jobs are leased row by row. Redis is optional and carries only notices that something has changed, never data, through the pub/sub of the Socket.IO Redis adapter. With it, a change reaches the clients of every process at once. Without it, or while it is down, each process finds the change in PostgreSQL within half a second. [Several server processes](#several-server-processes) has the details and the measurements.

The repository uses npm workspaces. `@krikbuzz/shared` is compiled first because the other two workspaces import its build output; the root scripts take care of the order.

## Shared contracts

Route paths and response schemas live in `packages/shared` as [Zod](https://zod.dev) schemas, and the TypeScript types are inferred from them. The backend is type-checked against a contract and validates requests with it. The frontend parses each response with it at run time. A breaking API change therefore fails the build, and an unexpected response, such as an HTML error page from a proxy, is treated as an error and not as data.

## Backend

| Path               | Responsibility                                                                                   |
| ------------------ | ------------------------------------------------------------------------------------------------ |
| `main.ts`          | Starts the server                                                                                |
| `configure-app.ts` | Route prefix, security headers, CORS, validation and error filters; also used by the HTTP tests  |
| `config/`          | Environment schema and validation                                                                |
| `database/`        | Connection options, migrations and the TypeORM CLI entry point                                   |
| `auth/`            | Signup, login, tokens, access guards and rate limits                                             |
| `users/`           | User accounts and the admin user list                                                            |
| `scoring/`         | Cricket rules: an innings worked out from its deliveries. No framework and no database           |
| `matches/`         | Match entities, the match API, and `MatchScorer`, the only code that writes balls                |
| `simulator/`       | Bowls the demo match, and the endpoint that starts and stops it                                  |
| `predictions/`     | Taking predictions, locking and scoring them, and the leaderboard                                |
| `chat/`            | The fan chat: storing and listing messages, repeated requests and the rate limit                 |
| `moderation/`      | Deciding whether a chat message may be shown, with the provider behind an interface              |
| `ai/`              | The language model interface, its Groq adapter, and the checks of names and numbers against data |
| `commentary/`      | AI commentary: the facts of a ball, the jobs, the worker, the checker and the commentary API     |
| `ask/`             | Ask the Match: the verified match context, answers from code, the prompt and the answer check    |
| `push/`            | Wicket alerts: subscriptions, the alert of each wicket, the worker and the Web Push sender       |
| `live/`            | Live updates over WebSockets: connections, replay, and the optional link to Redis                |
| `common/`          | Request validation and error handling                                                            |
| `cli/`             | Command-line tools                                                                               |
| `health/`          | `GET /api/health`                                                                                |

New features get their own Nest module next to these.

**The API does not start without its database.** It tries to connect five times, two seconds apart, and then exits with an error. `GET /api/health` returns exactly `{ "status": "ok" }`, so it reports that the process is up and that the database was reachable at startup. It does not check the database on each request.

**Configuration is validated once, at startup.** Every problem is reported together, by variable name and never by value, so credentials stay out of the logs.

## Authentication and authorization

```mermaid
flowchart LR
  Request --> AuthGuard["AuthGuard<br/>valid token, active account"]
  AuthGuard --> RolesGuard["RolesGuard<br/>role from the database"]
  RolesGuard --> Pipe["RequestValidationPipe<br/>shared Zod schema"]
  Pipe --> Handler
```

**Routes are private by default.** Both guards are global. A route is open only if it is marked `@Public()`, so forgetting an annotation locks a route and does not expose it. Admin routes add `@Roles('admin')`, and predictions `@Roles('fan')`.

**The token says who, the database says what.** The JWT holds the user's id, the issuer and an expiry, but no role. On each request, the guard loads the user and reads the current role and status. That costs one primary-key lookup, and in return a demotion or a disabled account takes effect at once. A role sent by the client is never read.

**Tokens** are signed with HS256 using `JWT_SECRET`, and the accepted algorithm and issuer are fixed in code. They last 8 hours by default, long enough for a day of play. There are no refresh tokens and there is no server-side logout: a client signs out by discarding its token.

**Signup cannot grant privileges.** The request schema rejects unknown fields, `UsersService.create` has no role parameter, and the database default is `fan`. Administrators are made only with the `user:set-role` command.

**Passwords** are hashed with Argon2id at the OWASP baseline (19 MiB, 2 passes). The column is left out of queries unless requested by name, response mappers list each field explicitly, and a database constraint refuses anything that is not an Argon2id hash.

**Login does not reveal which emails exist.** An unknown email and a wrong password give the same response, and both run one Argon2id check, so they take about as long. Signup does reveal a registered email, with status 409. Avoiding that would need email verification.

**Rate limits**

| Limit                         | Applies to                        |
| ----------------------------- | --------------------------------- |
| 5 failed logins in 15 minutes | One client address on one account |
| 60 login attempts a minute    | One client address                |
| 20 signups a minute           | One client address                |
| 60 predictions a minute       | One user                          |

The first limit is per address so that nobody can lock out a stranger's account. The trade-off is that guesses spread over many addresses are not caught. Counts are kept in memory: they reset on restart, and each API instance has its own. Running several instances needs a shared store, which the library (`rate-limiter-flexible`) supports through PostgreSQL or Redis.

**Errors do not leak.** Nest logs all properties of an unexpected error, which for a failed query includes parameters and row contents. `DatabaseErrorFilter` logs only the error code, constraint and stack trace, and the client gets a plain 500.

## Scoring

`backend/src/scoring` works out an innings from its deliveries. It is plain TypeScript without a database, a clock or random numbers, and ESLint refuses framework imports there. Its centre is one function: `applyDelivery(state, delivery)` returns the next state, or throws a `ScoringError` if the delivery could not have happened. Scoring a new ball and rebuilding an innings from stored balls both use it, so they cannot disagree.

### What each delivery counts for

| Delivery                            | Team total                              | Legal ball | Ball faced | Batter           | Bowler                         |
| ----------------------------------- | --------------------------------------- | ---------- | ---------- | ---------------- | ------------------------------ |
| Dot ball                            | 0                                       | Yes        | Yes        | 0                | 0                              |
| Runs off the bat, including 4 and 6 | The runs                                | Yes        | Yes        | The runs         | The runs                       |
| Wide                                | 1, plus any runs run; 5 at the boundary | No         | No         | 0                | All of it                      |
| No-ball                             | 1, plus any runs made off it            | No         | Yes        | Runs off the bat | 1, plus runs off the bat       |
| Byes and leg-byes                   | The runs                                | Yes        | Yes        | 0                | 0                              |
| Wicket                              | Only a run-out can come with runs       | As above   | As above   | Out              | Credited, except for a run-out |

### Rules

- **Overs count legal deliveries only.** 75 legal balls are 12.3 overs. Rates are calculated from balls and never from that decimal: run rate is `runs × 6 ÷ legal balls`, a bowler's economy is the same with the runs charged to them, and strike rate is `runs × 100 ÷ balls faced`. Before the first ball a rate is `null`, not 0.
- **Strike** changes with every run that is run, and again at the end of an over. The penalty run of a wide or no-ball is not run.
- **Boundaries** are recorded as such, because four runs can also be run. Only boundaries count as fours and sixes.
- **Wickets:** bowled, caught, lbw, run out, stumped and hit wicket. Off a no-ball or a free hit, a batter can only be run out. Off a wide, a batter can be run out, stumped or hit wicket.
- **A free hit** follows a no-ball in limited overs, and lasts until a legal ball has been bowled.
- **A maiden** is a full over that cost the bowler nothing. Byes and leg-byes do not spoil it.
- **Bowlers** finish the over they start, never bowl two in a row, and may bowl a fifth of the innings.
- **An innings ends** when the target is reached, when ten wickets have fallen or when the overs are complete. If the last ball is a wide or no-ball, it is bowled again first.
- **The result** is a win by runs, a win by wickets in hand, or a tie.

### Not supported yet

Matches with two innings a side, penalty runs, retired batters, a change of bowler during an over, super overs and corrections of a recorded ball. A match uses the eleven players of each team; there are no separate line-ups. After a run-out, the new batter comes in at the end that the completed runs lead to, which leaves out batters who had already crossed.

## Match data

`balls` is an append-only log and the source of truth. The totals on `innings` and the number of the newest ball on `matches` are written in the same transaction as each ball, and can be rebuilt from the log. [docs/data-model.md](docs/data-model.md) describes the tables.

```mermaid
sequenceDiagram
  participant S as Simulator
  participant M as MatchScorer
  participant E as Scoring engine
  participant DB as PostgreSQL
  S->>DB: BEGIN, renew the lease
  S->>M: next ball
  M->>DB: Lock the match row
  M->>DB: Read the balls of this innings
  M->>E: Rebuild the innings, apply the delivery
  E-->>M: New state, or an error
  M->>DB: Insert the ball, update totals and last sequence
  M->>DB: Lock or score the predictions of the over
  S->>DB: COMMIT
  Note over DB: Only now can the API see the ball
```

**Sequence numbers cannot repeat.** Each delivery takes the match's last number plus one while it holds a lock on the match row, so deliveries wait for each other. If that ever failed, the primary key of `balls`, `(match_id, sequence)`, would refuse the second ball. A delivery that fails is rolled back together with its number, so there are no gaps either.

**A ball is stored before anybody sees it.** The API reads only committed rows. Live updates are announced after the commit and read the ball from there too.

**Nothing about the score is kept in memory.** Each ball starts from the stored balls of the innings, at most a few hundred rows. An error or a crash therefore loses at most the ball that was being bowled.

**A match can be played again.** `round` counts the playings of a simulated match. A new round adds new innings, the old ones stay, and sequence numbers keep rising. A client that asks for everything after a number therefore gets the right answer across the end of a match too.

### Match API

- `GET /api/matches/:id` returns the scorecards of the current round, worked out from the balls in one database snapshot, so the total, the batters and the bowlers always agree.
- `GET /api/matches/:id/balls?since=` has no limit on the number of balls, because a client must be able to trust that nothing is missing. The server reads them in pages of 500 and streams them, so a long history does not fill its memory.
- `POST /api/matches/:id/simulate` states the wanted outcome, `start` or `stop`. It can be repeated without harm.
- Computer generated matches say so: `simulation` is `null` for all others.

## Simulator

The simulator runs inside the API process and needs no browser.

**What the administrator asked for is stored in the database.** `match_simulations.state` is `running` or `stopped`. Every process looks for running matches at a fixed interval and bowls one ball in each, so a simulation continues after a restart without anybody starting it.

**A lease keeps it to one simulator for each match.** Before a ball, a process must take or renew the lease on the match's row, in the transaction that also writes the ball. Any number of API processes can run, and only one of them bowls. A process that shuts down gives its lease back. One that crashes is replaced when the lease runs out, after twice the interval.

**Timing.** The interval is 2.5 seconds by default and is measured from the start of each ball, so slow queries do not add to it. The configuration refuses more than 2.8 seconds, which keeps the promise of a ball at least every 3 seconds. There is no break between innings or matches: the next ball starts the next one.

**Stopping is exact.** `stop` waits for a ball that is being written. Once it has answered, no other ball follows.

**Errors do not end it.** A failed ball is rolled back and tried again at the next interval. A lasting problem is logged once, and again when it is solved.

**Variety.** Each delivery is drawn from weights that resemble a T20: more fours in the first overs, more sixes and wickets at the end, and weaker batting from the bowlers. The delivery then goes through the scoring engine like any other, so the simulator cannot record something the rules do not allow.

## Predictions

Fans predict how many runs an over will bring: `0-5`, `6-10` or `11+`. The server alone decides whether an over is still open and what a prediction has earned. The countdown in the interface is only a hint.

### When an over closes

**An over has started when its first delivery is stored**, also if that is a wide. To decide that, a submission looks at the last stored ball of the innings. The totals would not do: they count legal balls only, so an over that began with a wide would seem not to have started.

**Balls and submissions wait for the same lock.** Both begin by locking the row of the match (`MatchScorer.lock`), and keep it until they commit. So for any over there are only two possible stories:

```mermaid
sequenceDiagram
  participant F as Fan
  participant P as PredictionsService
  participant DB as Row of the match
  participant S as Simulator
  F->>P: Over 5: "0-5"
  P->>DB: Lock
  S->>DB: Lock for ball 5.1 (has to wait)
  P->>P: Last ball is 4.6, so over 5 is open
  P->>DB: Store the prediction, COMMIT
  P-->>F: 201
  DB-->>S: Lock granted
  S->>DB: Store ball 5.1, lock predictions of over 5, COMMIT
  F->>P: Somebody else, over 5
  P->>DB: Lock
  P->>P: Last ball is 5.1
  P-->>F: 409
```

If the ball gets the lock first, the submission waits, then sees the ball and is refused. If that ball is rolled back, the submission is accepted, since the over has not started after all. This works for any number of server processes. No clock is involved, neither the client's nor the server's.

**The first over of an innings or a game is no different.** Its first ball creates the row of the innings, links the predictions made before it, and locks them, all in the transaction that holds the lock. A submission that comes after it sees the ball.

**Waiting fans do not hold up the match.** Each process lets at most three submissions into the database at a time, so only a few can be in front of a ball. With 500 submissions at the same moment, balls kept their rhythm of 2.5 seconds ([measurements](docs/testing.md#predictions-under-load)).

### Which innings are open

A request names the innings and the over, not the round. The server works out where the next ball goes with `inningsUpNext`, the function the scorer uses to place that ball, and takes the round from there. The response says which round it is.

| When                                 | Open                                                                         | Refused with 409                                                             |
| ------------------------------------ | ---------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| Before the first ball of a game      | Every over of the first innings                                              | The second innings, because until the first ball nobody knows who bats in it |
| During the first innings             | Its overs that have not started, and every over of the second innings        | Overs that have started                                                      |
| Between the innings                  | Every over of the second innings                                             | The first innings: "This innings is over"                                    |
| During the second innings            | Its overs that have not started                                              | The first innings, and overs that have started                               |
| After the last ball, simulated match | Every over of the first innings of the next game, which the next ball starts | The second innings of the next game, until that game has begun               |
| After the last ball, any other match | Nothing                                                                      | Everything: "This match is over"                                             |

So the first over of an innings can be called until its first ball. An innings is open once it is known who bats in it, and only while the match can still reach it. The interface offers the next two open overs.

The simulator has no break between games, so while it runs the first over of the next game can be called for one interval, 2.5 seconds. While it is paused after a game, the over stays open until it is started again. The second over of the next game is open from the last ball of the game before until its own first ball.

Every request for the first innings after the last ball of a game counts for the next game. A request that was meant for the game that has ended could only arrive that late from a page that missed the whole second innings. The interface follows every ball over the live connection, or asks every 4 seconds without one.

Other rules:

- One prediction for each user and over. A unique constraint decides, so two requests at the same moment cannot both succeed.
- A prediction cannot be changed or withdrawn. There is no endpoint for it.
- Matches without a limit of overs cannot be predicted.
- Only the role `fan` can predict. Administrators control the simulator, so they could pause it to their advantage.

### Transactions

| Transaction             | What it does, all or nothing                                                                                                               |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Submitting              | Lock the match, check the last ball, insert the prediction and the event `submitted`                                                       |
| First ball of an over   | Lock the match, insert the ball, set the predictions of the over to `locked`, insert the event `locked`                                    |
| Last ball of an over    | Lock the match, insert the ball, set the predictions of the over to `scored` with runs, bucket, points and time, insert the event `scored` |
| Last ball of an innings | As above, and set all predictions of the innings that are left over to `void`                                                              |

`settlePredictions` does this work inside the transaction that stores the ball. So there is never a complete over without results, nor results for a ball that was rolled back. There is also no separate job that could fail, lag behind or run twice.

### Points

| Prediction | 0 to 5 runs | 6 to 10 runs | 11 or more |
| ---------- | ----------- | ------------ | ---------- |
| `0-5`      | 10          | 3            | 0          |
| `6-10`     | 3           | 10           | 3          |
| `11+`      | 0           | 3            | 10         |

- **The runs are those of the scoring engine**, worked out from the stored deliveries: everything that was added to the total during the over, extras included.
- **An over is complete with its sixth legal ball.** Wides and no-balls add runs, but do not bring the end closer.
- **Nothing is scored twice.** A prediction moves in one direction only: `submitted`, `locked`, then `scored` or `void`. Only `locked` ones are scored, so a repeated attempt finds none.
- **The database checks the rule as well.** A row whose points do not follow from its two buckets, or whose bucket does not follow from the runs, is refused.

**When an innings ends early**, because all are out or the target is reached:

| Over                                             | Result                                                           |
| ------------------------------------------------ | ---------------------------------------------------------------- |
| Its sixth legal ball was the last of the innings | Complete, so it is scored as usual                               |
| It was cut short                                 | `void`. Nobody could know that only part of the over would count |
| It was never bowled                              | `void`                                                           |

A `void` prediction earns nothing and is left out of the leaderboard, so it does not count as wrong either.

### Leaderboard

It covers one match with all its rounds. Users are ranked by points alone. Equal points mean an equal rank, and the next ranks are skipped: 1, 2, 2, 4. Within a rank, the list has a fixed order: more correct predictions first, then fewer predictions, then the user ID. So the same data always gives the same list, and no page repeats or omits anybody.

**It is calculated when it is asked for, by one SQL query.** Nothing has to be kept in step with the predictions. The index `predictions_leaderboard_idx` holds only scored predictions and every column that is added up, so PostgreSQL does not read the table. With 5,000 players and 500,000 predictions, the query took about 0.15 seconds. For a live update, each process runs it once, however many clients are connected.

Only the user's ID and chosen name are public. Disabled accounts are not listed, but keep their predictions.

### Telling the clients

**Events are written with the change they are about.** Each transaction above also inserts a row in `prediction_events`. The live code sends only what it reads from that table. So an event cannot be sent for something that was rolled back, and cannot be lost if the process stops after the commit.

**Numbers make sure that nothing is sent twice.** Event numbers rise in the order of the commits, because the match is locked until then. Each connection has a cursor, the last event it was told about, as for balls. An announcement only says "look again". One that is lost or repeated does no harm.

**Clients have to ask for them** with `include=predictions`. All others get exactly the messages they got before.

**Personal parts go only to their owner**: `prediction:submitted`, the user's own prediction in `prediction:scored`, and `standing`. Nobody can see what others have predicted, only how many points they have.

Events are kept for an hour and are not replayed. A client that connects reads its predictions and the leaderboard through the REST API, which is the truth in any case.

## Live updates

`/ws?matchId=<id>&since=<seq>` sends every ball after `since`, first the stored ones and then each new one. The [README](README.md#live-updates) describes the messages.

### From the ball to the browser

```mermaid
sequenceDiagram
  participant S as Simulator
  participant DB as PostgreSQL
  participant H as LiveHub
  participant C as Clients of the match
  S->>DB: Store the ball, COMMIT
  S-)H: "demo has changed"
  H->>DB: Balls after the newest one I know?
  DB-->>H: Ball 346
  H-)C: { type: "ball", seq: 346 }
  loop every 500 ms
    H->>DB: Newest ball of each followed match?
  end
```

**Announcements carry no data.** After the commit, the simulator calls `MatchChanges.announce('demo')` and does not wait. The live code then reads the ball from the database like any other reader. A ball that was rolled back can therefore never be shown, and sending cannot slow down or fail the scoring transaction.

**A lost announcement is no problem.** Twice a second, `LiveHub` compares the newest number it knows with the database, in three small queries for all followed matches together. This also covers a crash between commit and announcement, and balls that another server process has bowled.

### The replay protocol

The obvious way is to read the missed balls, send them, and then subscribe to new ones. It loses every ball that is stored between these steps. Subscribing first and holding back new balls until the replay is done avoids that, but needs a buffer for each client and a rule for the moment of switching over.

Here, replaying and following are the same thing. Each connection has a **cursor**, the number of the last ball it was sent, and one loop (`MatchChannel.serve`), the only code that sends anything to it:

1. Compare the cursor with the newest stored ball.
2. If it is behind, send what lies between: from memory if that is recent, otherwise the next block of up to 500 balls from the database. Move the cursor.
3. Wait until the client has taken what was sent. Start again.
4. If the cursor is at the newest ball, sleep until there is news.

A new ball never goes to a client directly. It only wakes the loops, which find it in step 1. So there is no switch from replay to live, and no moment at which a ball could be lost, repeated or overtaken.

**Joining in the right order closes the last gap.** A new client is registered first, and only then is the database asked for the newest ball. A ball committed before the question is part of the answer. One committed after it is announced to a client that is already registered.

**The first state of the match is no older than the connection.** The channel keeps the last state of the match that it read, for the clients it already has. A new client is not sent that one first: it may have been read before a ball that was committed just before the client came. The first `match` message to a client comes from a read that began after the client was registered. So it counts every ball stored before the connection opened, and everything that a later `match` message adds happened while the client was connected. The match page relies on that for AI innings summaries.

### What a client can rely on

| Guarantee                        | Why it holds                                                                                                                                    |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| No ball after `since` is missing | Committed numbers have no gaps, and the loop sends everything between cursor and newest ball                                                    |
| No ball comes twice              | The cursor only moves forward, and only one loop sends                                                                                          |
| The order is ascending           | Same reason                                                                                                                                     |
| Only stored balls are shown      | Content is read from committed rows only                                                                                                        |
| `seq` is the number of the ball  | It is the primary key of the row, the same as `sequence` in the REST API                                                                        |
| Nothing is lost by disconnecting | The server keeps no state for a client that is gone. The client comes back with its last `seq`, to any server process, and also after a restart |

These hold for each connection. Balls that were [deleted from the database](docs/database.md#old-rounds-of-the-demo-match) cannot be sent: a client that asks for them gets those that are left.

### Many, slow and unwelcome clients

- **A slow client delays only itself.** Nothing is sent to it until it has taken what came before. Its cursor stays behind and catches up later, so messages do not pile up in the server's memory.
- **Long replays share their work.** Clients that catch up on the same balls get the same blocks from memory, and the messages of a block reach the network in one write. Only two blocks are sent at a time, and new balls have their turn in between.
- **Input is limited.** Clients have nothing to send except a token. Other messages are ignored, and one above 4 KB closes the connection. Addresses are checked with the shared schema before a connection is accepted.
- **Dead connections are found.** Clients are pinged every 25 seconds. That also keeps proxies from closing a quiet connection.

### Who may connect

Everybody, as with `GET /api/matches/:id`. A token is optional, but one that is presented has to belong to an active account. There is nothing to do over a live connection that would need a role: starting and stopping the simulator stays behind the `admin` check of the REST API.

An open connection is not closed when its token expires, since most of what it shows is public. From then on it is treated as a visitor's and gets nothing personal about [predictions](#telling-the-clients). The same goes for an account that has been disabled.

`CORS_ORIGINS` does not apply to `/ws`: browsers let any page open a WebSocket. That is harmless here, because the data is public and no cookies are involved.

### One address for two protocols

Socket.IO speaks a protocol of its own, which a plain `new WebSocket(...)` does not understand. The contract asks for a plain address, so the server looks at each new connection: one with Socket.IO's `EIO` parameter goes to Socket.IO, any other to a plain WebSocket server ([`live.server.ts`](backend/src/live/live.server.ts)). Behind that, `LiveHub` treats both alike.

Socket.IO's fallback to long polling is switched off. It would need a load balancer that sends each client to the same process every time. The REST API is the fallback instead.

### Several server processes

Processes share the work without knowing of each other. They agree through PostgreSQL: one of them bowls (see [Simulator](#simulator)), AI jobs are leased row by row, and the chat and Ask limits are counted in tables. Everything a client is sent is read from PostgreSQL by sequence number, so it makes no difference which process a client is connected to, or which process stored the change.

**How a process hears of a change.** The process that stores a change announces it inside itself (`MatchChanges`), once the transaction has committed. The announcement names only the match and the kind of change: `match`, `predictions`, `chat`, `commentary` or `summary`. It carries no data. Every process also looks in PostgreSQL every half second for changes it was not told about (`LiveHub`). So without Redis, a change reaches the clients of the other processes at most about half a second later.

**Redis passes the announcements on at once.** With `REDIS_URL` set, each process sends every announcement to the others through the [Socket.IO Redis adapter](https://socket.io/docs/v4/redis-adapter/) (`serverSideEmit`). A process that receives one reads the change from PostgreSQL, as if it had stored it. Since the notice carries no data and each client is served from PostgreSQL after its own cursor:

- a lost notice costs only time: the next look finds the change;
- a notice that arrives twice, or after the look, sends nothing twice;
- Redis holds nothing that a restart could lose. The sequence numbers in PostgreSQL stay the only truth.

**When Redis fails**

| Situation                        | What happens                                                                                                                                                                                                                      |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Redis cannot be reached at start | The process starts anyway, and connects when Redis is there                                                                                                                                                                       |
| Redis goes down                  | Announcements are dropped, not queued: a late notice is worth nothing, and a queue would grow for as long as the outage lasts. Clients get each change from the look every half second. Scoring, chat and AI never wait for Redis |
| Redis comes back                 | Both connections of each process reconnect, tried after 100 ms and then twice as long each time, up to 5 seconds. The listening one subscribes again by itself                                                                    |
| The password or address is wrong | The process works as without Redis, and says so in its log                                                                                                                                                                        |

**Version 3 of the Redis protocol.** The connections speak RESP 3, which Redis has understood since version 6, and which is the default of the client (`redis`, node-redis). With RESP 2, node-redis 6.4 has a fault that the tests against a real Redis server found: a process that starts while Redis is down asks for its subscriptions then, and once Redis is back, it reads every message as the answer to a command, fails, and passes nothing on. With RESP 3, messages come in a form of their own, and the fault does not arise.

Each Redis connection logs a problem once, and `Works again` when it ends. The log names the kind of problem and never the address, port, user or password: `ECONNREFUSED`, `Redis answered WRONGPASS`, `SocketClosedUnexpectedlyError` ([`redis.ts`](backend/src/live/redis.ts)). An invalid `REDIS_URL` stops the process with a message that names the variable but not its value.

**What all processes share.** `DATABASE_URL`, `JWT_SECRET` and `REDIS_URL`. Each process checks every token itself: the signature with the shared key, then the account in PostgreSQL. So a token from one process works on every other, and a disabled account is refused by all of them at once.

**What each process keeps to itself.** Live connections: a client whose process goes away reconnects to any process with its cursors, and gets what it missed first. The login and signup limits, which are counted in memory (see [Authentication](#authentication-and-authorization)): with several processes, an address can make that many attempts on each.

| Set-up                     | `REDIS_URL`                                                                                     |
| -------------------------- | ----------------------------------------------------------------------------------------------- |
| One process                | Leave it out                                                                                    |
| Several processes, locally | `redis://default:password@localhost:6379`                                                       |
| Several, in production     | The same address for all processes, with a password and TLS: `rediss://user:password@host:6380` |

**What has been tested.** Two server processes on one PostgreSQL without Redis, including a restart (`live-processes.spec.ts`), and against a real Redis server (Redis 8.12.2 for Windows, on one machine, on 23 December 2026):

- `npm run test:redis`: several servers in one process, with Redis killed and started again, and servers that start while it is down. With RESP 3 in place it passed ten runs out of eleven. The other failed because the test began to count the log lines of the recovery too late; with that fixed, it passed six runs out of six.
- `npm run test:multi-instance`: two separate API processes, one Redis server, one PostgreSQL database and 52 clients, through moving clients, a Redis outage and the crash of the process that bowls. Of seven runs, six passed. The other reported prediction events out of order because the script sorted their numbers as text, so that 1000 came before 999; the script was fixed. In all seven, no client missed or repeated a ball, chat message, commentary line, innings summary or prediction event.

| Measured in the six runs that passed                             | Result                                                      |
| ---------------------------------------------------------------- | ----------------------------------------------------------- |
| Delay of a ball under normal conditions, every client            | P50 10–11 ms, P95 16–20 ms, P99 25–34 ms; the slowest 50 ms |
| The same, for balls bowled by the other process                  | P50 10–11 ms, P95 19–21 ms, P99 24–35 ms                    |
| Chat, commentary and prediction events under normal conditions   | P99 at most 23, 19 and 56 ms                                |
| While Redis is down, a ball from the other process               | P50 248–270 ms, at most 488–559 ms: the half-second look    |
| From the start of Redis until both processes listen to it again  | 1.30–1.34 s: the next attempt of the client                 |
| Catch-up of 10 clients that move to the other process            | at most 16–128 ms                                           |
| Catch-up of 26 clients after their process crashed and restarted | at most 198–268 ms                                          |
| Gap between two balls when the other process takes over bowling  | 0.82–1.16 s                                                 |

These are the numbers of one Windows machine on which all processes run together. A network between the processes and Redis adds its own delay.

### Behind a reverse proxy

Forward `/ws` to the API like `/api`, with WebSocket upgrades allowed. Do not close connections that are quiet for less than 30 seconds. Clients may be sent to any process.

## Fan chat

`POST /api/matches/:id/chat` posts a message, `GET` reads them, and live connections with `include=chat` bring each new one. The [README](README.md#fan-chat) describes the API, and [docs/chat.md](docs/chat.md) the moderation provider and its set-up.

### Sending a message

```mermaid
sequenceDiagram
  participant F as Fan
  participant C as ChatService
  participant DB as PostgreSQL
  participant M as ModerationService
  participant G as Groq
  participant H as LiveHub
  F->>C: POST { text }, token, Idempotency-Key
  Note over C: Token, fan role, text (400, 401, 403)
  C->>DB: Match exists? Key seen before? Rate limit
  Note over C: 404, the first answer again, 429
  C->>M: May this be shown?
  M->>G: Policy + text (cached, limited)
  G-->>M: {"violation": 0}
  Note over M: Fails closed: 503
  C->>DB: Number and store, COMMIT
  C-)H: "demo has changed"
  C-->>F: 201, the message
  H->>DB: Messages after the newest one I know?
  H-)F: { type: "chat:message" } to every follower
```

**The cheap checks protect the expensive ones.** Validation, the role, the match, a repeated request and the rate limit all come before the moderator, so Groq is asked only about messages that could be posted. No transaction is open while the moderator thinks.

**Nothing is shown before it is approved.** There is no "pending" message: a message is stored only once the moderator has decided, as approved with a number, or as blocked without one. Everything that lists or sends messages asks for a number, so a blocked message cannot be listed or sent by any query. A message that could not be checked is not stored at all.

**The sender and the time come from the server.** The body may hold `text` and nothing else; a body with a `userId`, a time or a number is refused with 400, rather than ignored. The sender is the owner of the token, which is checked against the database on every request, so a disabled account or one that has become an administrator is refused at once. The time is taken by the database when the message is stored.

### Numbers without gaps

Each approved message gets the next number of its match, from a counter in `chat_counters` that is updated in the same statement as the message is inserted. The counter row stays locked until the commit, so numbers become visible in their order and without gaps, exactly as ball numbers do. Chat numbers are separate from ball numbers, and the counter is separate from the row of the match, so a rush of messages does not queue behind the scoring of a ball. [docs/data-model.md](docs/data-model.md#chat_counters) has the statement.

**Gaps are handled anyway.** When an account is deleted, its messages go with it, and their numbers are never seen again. Readers move past numbers that no longer exist instead of waiting for them.

### Repeated requests

A client may send an `Idempotency-Key`. Its first use is stored with the message, approved or blocked, under `UNIQUE (user_id, key)`. A request with a key that was used before gets the first answer, without asking the moderator again and without counting against the rate limit. If the text or match differs, it gets 409. Two requests with the same key that arrive at the same moment both try to insert, and the unique constraint lets only one of them succeed; the other reads what the first one stored. The web client keeps the key while the text is unchanged, so a retry after a lost answer cannot post a message twice.

### Rate limit

5 messages per user in any 10 seconds, enforced by [`chat-rate-limiter.ts`](backend/src/chat/chat-rate-limiter.ts).

**PostgreSQL, not memory and not Redis.** A limit in memory would start again with every restart and every server process. Redis is optional in this project, and each process must work without it, so the limit should not depend on it. PostgreSQL is the one service every process already shares. The cost is one small statement for each message, far less than the moderation that follows.

**One statement counts and records.** `chat_rate_limits` holds the times of each user's recent attempts. An upsert drops the times that have left the window and adds the new one, but only if fewer than five remain. It locks the user's row, so of twenty attempts that arrive at the same moment exactly five get through; a test checks that. The window slides: one slot is free again when the oldest attempt is 10 seconds old, by the database's clock, which all processes share. The 429 says in `Retry-After` how long that is.

Refused attempts are not recorded, so a fan who waits always gets through. Blocked messages and those that could not be checked do count: otherwise somebody could keep the moderator busy for free.

### Moderation

The chat asks `ModerationService`, which asks a `ContentModerator`. `GroqModerator` is the only production implementation; tests provide their own.

**It fails closed.** Every way out of `ModerationService` is a decision or a `ModerationUnavailableError`, which becomes 503. A provider that throws something unexpected, answers late, answers something that cannot be read, or stops in the middle of its answer causes a 503 as well. The rule lives in one place, and tests check it for each kind of failure.

**It protects the provider and the API.** Decisions are cached for 10 minutes by text, at most 8 checks run at a time, a queue of 100 is cut off, and after three failures in a row the provider is left alone for 15 seconds. Each attempt has a timeout, and there is one retry, so a fan waits at most about 10 seconds.

**It keeps secrets out of the logs.** Failures are logged by kind ("HTTP 401", "timed out"), never with the provider's message, which may quote the key or the text. Blocked messages are logged by match and category, never by text.

[docs/chat.md](docs/chat.md#moderation) has the model, the policy, the costs and the limits.

### Live delivery and replay

Chat messages travel over the same connection as balls, and by the same method, with a [cursor](#the-replay-protocol) of their own. `ChatChannel` ([`chat-channel.ts`](backend/src/live/chat-channel.ts)) does for messages what `MatchChannel` does for balls:

1. A client asks for `include=chat` and gives `chatSince`, the number of the last message it has. Without it, the cursor starts at the newest message, so the client gets those posted after it connected.
2. One loop per client compares its cursor with the newest message, sends what lies between, from memory (the latest 200) or from the database (100 at a time), and moves the cursor.
3. A new message only wakes the loops. They find it in step 2.

So replaying and following are one thing, and the race between a replay and new messages cannot lose, repeat or reorder a message. As a second guard, a client is never sent a message at or before its cursor, whoever hands it over.

**After the commit, through the database.** The chat announces a change only after the commit, and the announcement carries no data: the channel reads committed messages, like any other reader. The twice-a-second check of `LiveHub` also compares the newest message number of each followed chat, so a lost announcement, or a message that another server process stored, is found within half a second.

**Reconnection and restarts.** The server keeps nothing for a client that is gone. A client that comes back, to any process or after a restart, gives its last number as `chatSince` and gets everything after it. A `chatSince` beyond the newest message, for example after a database was restored, counts as the newest, so the client does not wait for messages that will never come.

**Balls first.** Chat replays share the limit of two at a time with ball replays, and yield between two pages. The chat's own database work for posting is limited to three statements at a time in each process, so a rush of messages leaves connections for balls and predictions. Clients that do not ask for `chat` get exactly the messages they got before. A test plays a match at full speed while fans chat, and checks that no ball is late.

### Security decisions

| Risk                        | Decision                                                                                                                                                              |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Impersonation, forged times | The sender comes from the token and the time from the database. A body with any field but `text` is refused                                                           |
| Administrators posting      | `@Roles('fan')` on the route, checked on the server for every request against the current role in the database                                                        |
| Script injection            | Messages are stored and returned as the text that was sent, and the client renders them only as React text, never as HTML. Tests check both ends with `<img onerror>` |
| Hidden or misleading text   | Control characters and direction overrides are refused. Runs of spaces and line breaks become one space, so a message is always one line                              |
| Large requests              | JSON bodies are limited to 16 KB (413), and a text to 280 characters after tidying (400). Live connections accept nothing but a token                                 |
| Private data                | A message shows the sender's ID and chosen name, nothing else. Blocked messages are never returned                                                                    |
| Flooding                    | The rate limit, shared by all processes, and the limits on moderation                                                                                                 |
| Leaked keys                 | The key is read from the environment only, never logged or returned, and the provider's address is fixed in code                                                      |
| Cross-origin pages          | `CORS_ORIGINS` decides which origins may post. They may send `Idempotency-Key` and read `Retry-After`, nothing more                                                   |

### Limits of the design

- Real moderation has been checked against Groq with seven sample messages, not measured on real chat. See [docs/chat.md](docs/chat.md#what-has-been-verified).
- The decision cache is per process: two processes may ask Groq about the same text.
- Messages cannot be edited, reported or removed by an administrator yet.
- The web client keeps the latest 1,000 messages of a chat; older ones remain in the API.

## AI commentary

Every stored ball gets one line of AI commentary, written from that ball's facts only. [docs/ai.md](docs/ai.md) has the models, the checks, the limits and what has been verified against Groq; the [README](README.md#ai-commentary) has the API.

```mermaid
sequenceDiagram
  participant S as MatchScorer
  participant DB as PostgreSQL
  participant H as LiveHub
  participant W as CommentaryWorker
  participant G as Groq
  participant C as Client
  S->>DB: Ball, scorecard and a pending job, COMMIT
  S-)H: "demo has changed"
  H-)C: { type: "ball" }
  S-)W: Something is due
  W->>DB: Claim up to 8 jobs (SKIP LOCKED, lease), COMMIT
  W->>G: The facts of those balls, no transaction open
  G-->>W: { lines }
  Note over W: Check each line against its ball
  W->>DB: ready with the next commentarySeq, or try again later, COMMIT
  W-)H: "demo's commentary has changed"
  H->>DB: Lines after the client's commentary cursor?
  H-)C: { type: "commentary" }, once the client has the ball
```

**The job is written with the ball.** The scorer inserts a `pending` row into `ball_commentaries` in the transaction that stores the ball. That is an outbox in PostgreSQL: a committed ball always has its job, a ball that is rolled back has none, and a restart loses nothing. No queue service is needed, and `UNIQUE (match_id, ball_sequence)` makes a second line for a ball impossible.

**Nothing waits for the model.** The ball is sent to clients when its transaction commits, exactly as before; the commentary worker only starts afterwards. The worker claims its jobs in a short transaction, asks the model with no transaction and no lock open, and stores the result in another short transaction. So a model that is slow, fails or is out of quota cannot delay a ball, a score or a prediction. A test bowls 30 balls while the model does not answer at all, and checks that every ball arrives, in order and within a second of being bowled.

**Several processes share the work.** Each process runs a worker. Jobs are claimed with `FOR UPDATE SKIP LOCKED` and a lease of 120 seconds, so two workers never write the same ball, and a process that dies leaves its jobs to another once the lease has run out. A ball of the process itself wakes its worker at once; others are found within a second.

**Few requests.** One request covers up to 8 balls. `AI_COMMENTARY_MIN_INTERVAL_MS` spaces requests out, and the balls bowled in between are written together. The Groq adapter reads the rate-limit headers after every answer, and when the quota is almost gone the worker waits for the time that Groq gave instead of collecting 429s.

**Retries come from the database.** A temporary failure sets `next_attempt_at` with exponential backoff, from 2 to 60 seconds; a rejected line is tried again after 2 seconds. After 3 attempts, or when the ball is older than 10 minutes, the line becomes `unavailable`, for good. So does a line whose ball will be older than that before the provider's quota is back: it could not be live any more. When the provider has said how many requests come back, only as many lines wait as those requests can write, the oldest first; the others become `unavailable` at once. Every ending is stored, so a line is never left pending for ever.

**The model is checked, not trusted.** The checker ([`commentary-check.ts`](backend/src/commentary/commentary-check.ts)) compares every name and number with the ball's facts, every claimed wicket, four or six with what happened, and every shot, place and fielder with the scorer's notes; it rejects word lists of what the data cannot hold, such as crowds, injuries and intentions. The names and numbers are checked by [`grounding.ts`](backend/src/ai/grounding.ts), which Ask the Match uses too.

**Numbered when finished.** A finished line, ready or unavailable, gets the next `commentarySeq` of its match from `commentary_counters`, in the statement that finishes it, as chat messages get theirs. Numbers therefore become visible in order and without gaps, and the replay can use them as a cursor. They are not ball numbers: lines finish in their own order, and `ballSeq` says which ball each belongs to.

### Live delivery and replay

`CommentaryChannel` ([`commentary-channel.ts`](backend/src/live/commentary-channel.ts)) works like the chat's channel, on the same base ([`numbered-channel.ts`](backend/src/live/numbered-channel.ts)): one loop per client compares its `commentarySince` cursor with the newest line, sends what lies between from memory or from the database, and moves the cursor. A change only wakes the loops, and the twice-a-second check of `LiveHub` compares the newest line of each followed match, so a lost announcement or a line written by another process is found.

**A line never overtakes its ball.** The loop sends a line only when the client's ball cursor has reached the line's ball, and waits otherwise; each new ball sent to the client wakes it again. A client that replays a long history therefore gets each ball before its line, and a line for a ball it never asked for (before its `since`) is sent at once.

**Balls first.** Commentary replays share the limit of two at a time with ball and chat replays. Clients that do not ask for `commentary` get exactly the messages they got before.

## AI innings summaries

When an innings ends, an AI model writes three highlights of it from the facts of that innings alone. [docs/ai.md](docs/ai.md#innings-summaries) has the model, the checks, the quota and what has been verified against Groq; the [README](README.md#ai-innings-summaries-1) has the API.

```mermaid
sequenceDiagram
  participant S as MatchScorer
  participant DB as PostgreSQL
  participant H as LiveHub
  participant W as InningsSummaryWorker
  participant G as Groq
  participant C as Client
  S->>DB: The last ball, the closed innings and a pending summary job, COMMIT
  S-)H: "demo has changed"
  H-)C: { type: "ball" }, { type: "match" }
  S-)W: Something is due
  W->>DB: Claim one job (SKIP LOCKED, lease), COMMIT
  W->>DB: The facts of the innings (REPEATABLE READ), COMMIT
  W->>G: The facts, no transaction open
  G-->>W: { highlights }
  Note over W: Check the three highlights against the facts
  W->>DB: ready with the next summarySeq, or try again later, COMMIT
  W-)H: "demo's summaries have changed"
  H->>DB: Summaries after the client's summary cursor?
  H-)C: { type: "innings:summary" }, once the client has the last ball
```

**The job is written with the last ball.** When a ball ends an innings, the scorer inserts a `pending` row into `innings_summaries` in the transaction that stores the ball and closes the innings, as it does for commentary. A committed end always has its job, a ball that is rolled back leaves none, and a restart loses nothing. `UNIQUE (innings_id)` makes a second summary of an innings impossible, and the insert ignores a duplicate. The row also records `last_ball_sequence`, the ball that ended the innings, with a foreign key to it.

**Nothing waits for the model.** The closing ball, the final score and the next innings are sent as before. The worker reads the facts in a short transaction of its own, asks the model with no transaction and no lock open, and stores the result in another short transaction. A test bowls on through the next innings while the model does not answer at all.

**The facts come from code.** `InningsSummaryContextService` reads the innings, its balls and the players at one moment, in a `REPEATABLE READ` transaction, and runs the scoring engine over the balls, as the scorecard does. The total, how the innings ended, the leading batters and bowlers, the partnerships, the fall of wickets, the scoring periods, the boundaries and the result of a chase are all worked out there. The model only chooses three of those facts and words them. If the innings has not ended, there is no context, and nothing is asked.

**One innings at a time.** Each process runs a worker that claims one due job with `FOR UPDATE SKIP LOCKED` and a lease of 120 seconds. Two workers never write the same innings, and the job of a process that dies is due again once the lease has run out. A ball of the process itself wakes its worker at once; other processes' innings are found within 2 seconds.

**Its own quota.** Summaries use their own model, not the commentary model, so they never take commentary's requests. The model they use (`openai/gpt-oss-120b` by default) also answers Ask the Match, so summaries stop while 20 requests of the day or fewer are left on it (`AI_SUMMARY_RESERVED_REQUESTS`), and leave those to the fans. The adapter reads Groq's rate-limit headers after every answer, and the worker waits for the time Groq gave instead of collecting 429s.

**Retries come from the database.** A rejected answer is asked for again after 5 seconds; a timeout or an outage after 5 seconds, doubling up to 5 minutes, or after the wait that Groq asked for. After 3 attempts, or an hour after the innings ended, or at once when the provider refuses the request, the summary becomes `unavailable`, for good. Every ending is stored, so a summary is never left pending for ever, and nothing is made up in its place.

**The model is checked, not trusted.** The checker ([`innings-summary-check.ts`](backend/src/summaries/innings-summary-check.ts)) accepts an answer whole or not at all: exactly three highlights, each short, plain text, about a fact of the innings and not about the same fact as another. Every name must be a player or team in the facts, every number, also in words or as an ordinal, must be in the facts, and a number given to a player must belong to that player. Word lists reject what the data cannot hold: speculation, reactions and judgements, momentum and intentions, details such as shots and the pitch, and talk about the AI or its instructions. Names and numbers use the same [`grounding.ts`](backend/src/ai/grounding.ts) as commentary and Ask the Match.

**Numbered when finished.** A finished summary, ready or unavailable, gets the next `summarySeq` of its match from `summary_counters`, in the statement that finishes it. Only after that commit is the change announced, so a client never hears of a summary that was not stored.

### Live delivery and replay

`SummaryChannel` ([`summary-channel.ts`](backend/src/live/summary-channel.ts)) is a third channel on the base of the chat and commentary channels ([`numbered-channel.ts`](backend/src/live/numbered-channel.ts)), with its own cursor, `summarySince`. A change only wakes the loops of its clients, and the twice-a-second check of `LiveHub` compares the newest summary of each followed match, so a lost announcement or a summary written by another process is found.

**A summary never overtakes the end of its innings.** The loop sends a summary only when the client has been sent the ball that ended the innings, and waits otherwise. A client that replays a whole match therefore sees each innings end before its summary.

**What the connection does not send, the first state shows.** A client without `summarySince` is sent only the summaries finished after it connected. An innings that ended before that is over in its first `match` message, which counts every ball stored before the connection (see [the replay protocol](#the-replay-protocol)); the page reads the summaries of those innings from the API. An innings that ends in a later `match` message ended after the connection opened, so its summary is finished later too, and sent.

**Only those who ask.** Clients that do not ask for `summaries` get exactly the messages they got before.

## Ask the Match

`POST /api/matches/:id/ask` answers one question about one match with `{ "answer" }`. [docs/ai.md](docs/ai.md#ask-the-match) describes the policy and the checks.

**The data is built in code.** `MatchContextService` reads the match, its innings and its balls from PostgreSQL and lets the scoring engine work out the scorecards. Totals, run rates, strike rates, economy, extras, fall of wickets, partnerships, chases and the ranking of leaders all come from code, and an integration test compares them with SQL over the stored balls. The model never calculates.

**Code answers first.** [`ask-intents.ts`](backend/src/ask/ask-intents.ts) recognises the questions that have an exact answer (the score, the top scorer, the run rate, extras, what is needed in a chase, who is winning) and the ones that must be refused (the future, injuries, other matches, attempts to change the rules), and answers them word for word from the context, without the model. Only the rest go to the model, which may only explain the same context. Where the match stands is decided in code too, as `standing` in the context: its phase, and a winner only for a completed match with a recorded result. A side ahead on the run rate is never called the winner.

**The model's answer is checked.** Every number and name must be in the context, each labelled number must have the meaning of its field, and talk of a chase, of speculation or of injuries is rejected, as is a winner that `standing` does not have. A rejected answer is asked for once more, within a budget of 4 seconds; then the fan gets "I can't verify that from the available match data." The model's failure is a 503, never an invented answer.

**It runs in the request, apart from the match.** Questions touch nothing that scoring or live updates use: the context is read without locks, and at most 4 questions per process are with the model at a time. Each user may ask 10 questions in any 60 seconds, counted in PostgreSQL for all processes, as the chat counts messages. Questions and answers are not stored, and not logged: the log has the kind of question and how long it took.

**Questions by voice stay in the browser.** [`useSpeechInput`](frontend/src/features/ask/useSpeechInput.ts) uses the browser's own speech recognition (`SpeechRecognition`, or `webkitSpeechRecognition` in Chrome and Edge) for one question at a time, and puts the text in the field for the fan to check and send. The API, its contract and its limits are unchanged: a spoken question is sent like a typed one. There is no new dependency and no audio reaches the application, though the browser may send it to its maker's speech service. Without speech recognition there is no microphone button.

## Wicket alerts

A fan can ask for a push notification on a browser whenever a wicket falls in a match. [docs/push-and-offline.md](docs/push-and-offline.md) has the sequence, the set-up and the limitations; the [README](README.md#wicket-alerts) has the API.

**An outbox, like the AI jobs.** When a ball takes a wicket and somebody follows the match, `MatchScorer` inserts a row into `wicket_alerts` in the ball's transaction. The row's key is the ball, `(match_id, ball_sequence)`, so a wicket can never have two alerts. The insert runs in a savepoint, so a missing table or any other failure there is rolled back and logged, and the ball is stored and sent as always. The ball's transaction does no more than this one insert, however many browsers follow the match.

**Sent after the ball, until it has arrived.** `WicketAlertWorker` wakes when a match changes, and polls every 2 seconds for the work of other processes. It hands an alert out as one row in `wicket_alert_deliveries` for each browser, because browsers succeed and fail independently and only a state for each of them can say, after a crash, who has the alert. A delivery is claimed with `FOR UPDATE SKIP LOCKED` and a lease of 60 seconds, sent with no transaction open, at most 8 at a time, and is `sent` only when the push service has taken it. Failures that may pass are tried again with growing pauses, up to 16 attempts within the hour in which a wicket is news. A process that dies loses its leases, and the next one takes over. Subscriptions that the push service answers with 404 or 410 are deleted.

**At least once, on purpose.** Sending to a push service and storing its answer cannot be one transaction, so a crash between the two leaves a choice: perhaps lose the alert, or perhaps send it twice. It is sent again, under the same notification ID, so that the second copy replaces the first in the push service (`Topic`) and on the screen (the tag). Conditions on the attempt number keep a late answer of an old attempt from disturbing a newer one.

**The sender is behind an interface** (`PushSender`), which says whether a failure may pass. `WebPushSender` uses `web-push`: messages are encrypted for the browser (RFC 8291) and signed with a short-lived token made with the server's VAPID key. Without VAPID settings, an `UnconfiguredPushSender` takes its place: the push endpoints answer 503, alerts are marked skipped, and nothing else changes. The integration tests use a sender that records what it is asked to send; delivery through a real push service was checked by hand in production, see [docs/testing.md](docs/testing.md#wicket-alerts).

**Trust.** Only addresses of known push services are accepted, so a fan cannot make the server send requests to a host of their choice. Addresses are never logged or returned, because whoever holds one can send that browser messages. A message contains public facts of the match only.

## Database

- **Migrations are the only way the schema changes.** TypeORM's `synchronize` is off in every environment, and migrations are a separate deployment step, so several API instances never race to alter the schema.
- **One definition of the connection.** The application and the TypeORM CLI both use `createDataSourceOptions`.
- **Migrations are registered explicitly** in `database/migrations/index.ts`. A unit test fails if a file is missing from the list or out of order.
- **Entities and migrations are compared in the tests.** An integration test fails if TypeORM finds any difference between the entity classes and the migrated schema.
- **Constraints repeat the important rules**, so they also hold for scripts and manual changes. Email uniqueness relies on the database, because two simultaneous signups could both pass a lookup.
- **Tables arrive with the features that need them.** Accounts, matches, predictions, the chat, AI commentary, AI innings summaries and wicket alerts exist. [docs/data-model.md](docs/data-model.md) describes them.
- **The demo match is part of the migrations**, so every installation has it. It arrives stopped and without any balls.

## Frontend

| Path          | Responsibility                                                      |
| ------------- | ------------------------------------------------------------------- |
| `app/`        | Store, routes and providers                                         |
| `theme/`      | Design tokens and the Material UI theme                             |
| `layout/`     | Application shell and navigation                                    |
| `pages/`      | One component per route                                             |
| `features/`   | State and components grouped by feature                             |
| `components/` | Presentational components with no feature knowledge                 |
| `api/`        | The Axios instance                                                  |
| `sw/`         | The service worker: the app shell offline, and wicket notifications |
| `pwa/`        | Registering the service worker, and offering a new version          |
| `preview/`    | Screens with fictional data, in development only                    |

**State has two homes.** Data from the server belongs to TanStack Query, which handles caching, retries and refetching. State that exists only in the client, such as whether the mobile navigation is open, belongs to Redux Toolkit. Server data is not copied into Redux.

**The application shell stays; only the page changes.** `AppShell` holds the header, the side navigation, the footer and the mobile navigation, and stays mounted on every route. Only `PageArea` ([`layout/PageArea.tsx`](frontend/src/layout/PageArea.tsx)), the `<main>` element around the route's page, changes with the address. The parts of the shell are memoised, so a change of page does not render them again, and the page keeps its vertical scrollbar, so short and long pages do not shift sideways.

- A page that navigation brings in fades up from half opacity in 160 ms (`pageEntrance` in `theme/tokens.ts`), through the Web Animations API. It can be used at once, and nothing is mounted twice for the effect. The first page and visitors who ask for reduced motion get no fade.
- A polite live region tells screen readers the title of the new page, as a full page load would. Focus stays where it was, such as on the link in the navigation.
- The mobile navigation closes when the address changes.

**One origin.** The client calls `/api` and `/ws` on its own origin and a proxy forwards the request. Vite does this in development; a reverse proxy should do it in production. To host the API on another origin instead, set `VITE_API_BASE_URL` and `CORS_ORIGINS`. The client then looks for `/ws` at the root of that origin. The public deployment works this way: the client is on Vercel, and the API on Render with PostgreSQL on Neon.

**The session is a token.** Redux holds the access token and nothing else about the user. Name and role always come from `GET /api/auth/me`, and if the API refuses the token, the client signs out. The role only decides what the menu says; the API decides what is allowed.

The token is kept in `localStorage`, so a login survives a reload. A script injected into the page could read it. Three things limit that risk: React escapes everything it renders, the chat renders messages only as text (a test fails if it ever uses `dangerouslySetInnerHTML`), and tokens expire after 8 hours. An `HttpOnly` cookie would remove the risk, but needs changes to the API (cookies and protection against cross-site requests). Now that the client shows what other users write, that is the next step for security.

**Views are separate from their data.** Each page exports a view that takes its data as a prop, in one of three states: loading, error or ready. The page passes it what the API has. The development preview passes the same views fictional data. See [docs/design-system.md](docs/design-system.md).

**One adapter between API and views.** `features/matches/fromApi.ts` turns responses into what the components show. Scores, rates and statistics come from the API; the client does not calculate them.

**Matches are followed live, with REST as the way in and the way out.** A page reads the match from the API once. Then it opens a live connection with `since` set to the newest ball it has, and writes what arrives into the TanStack Query cache, so views do not know where data comes from. The parts are:

- `liveFeed.ts` holds the connection. It remembers the last number received, ignores repeated balls, and asks for the rest whenever it has to connect again. If the login has expired, it goes on as a visitor. It passes on balls together with the score that counts them, so commentary and scoreboard always match.
- `snapshot.ts` adds the new balls to the known ones. If any were missing in between, it says so, and the page reads them from the API.
- `useMatches.ts` connects both to the cache. A pushed update cancels API requests that are still on their way, because their answer would be older.

**Pages hand the live connection on.** When one page replaces another, for example the list of matches after the match centre, the new page takes over the old page's connection if it asks for the same thing: the same API origin, match and token, predictions or not, and a `since` equal to the newest ball the connection has delivered. It then misses nothing, gets nothing twice, and the server sees no new connection. Closing waits for a microtask, so that the page that replaces the old one, which is set up in the same task, can take the connection first. A connection that no page takes over is closed then, before any timer runs. A connection that has been lost is not handed on, and a page that wants the chat, AI commentary or innings summaries always gets a connection of its own, because those have cursors of their own and a summary depends on the first score of its connection. The hand-over happens in the client alone (`liveFeed.ts`): the server and the `/ws` contract are the same as before.

**Without a connection, the page asks the API every two seconds**, as long as it takes. The status beside the match says so, and changes back when the connection is there again. Only if the API fails too does the page say that updates have stopped, and it keeps the last score. The header reads the list of matches every 15 seconds to notice new ones.

**Predictions use the same connection.** `usePredictions.ts` reads the user's predictions and the leaderboard once, and `receive.ts` then writes each event into the cache. After a lost connection both are read again, and without one they are read every four seconds. `overs.ts` works out from the score which overs to offer and how many balls are left. The API has the last word: if it refuses, the card says why.

**The chat rides on the same connection, with its own cursor.** Opening the chat adds `chat` to the topics of the match's connection; the balls go on as before. The parts are in `features/chat`:

- `useMatchChat.ts` reads the latest page once, then takes each `chat:message` from the connection. Messages that arrive before the page are held back and added after it. When the connection is not there, it reads new messages from the API every three seconds.
- `chatLog.ts` keeps the messages in order of `sequence`, each once, and `through`: the number up to which nothing is missing. A message beyond `through + 1` means a gap, and the missing ones are read from the API with `after`. When the connection has to be made again, `chatSince` is `through`.
- `ChatPanel.tsx` is the view, and `ChatDock.tsx` places it: beside the match on screens of 1200 px and more, as a sheet over the page below that. The score and the current over stay at the top of the chat.
- Sending uses an `Idempotency-Key` that is kept while the text is unchanged, so a retry after a lost answer does not post twice. The answers 422, 429 (with a countdown from `Retry-After`) and 503 each have their own message.

A finished match is followed live only while its chat is open, so that new messages still arrive.

**AI lines ride on the same connection too.** The match page adds `commentary` to the topics of the match's connection. The parts are in `features/commentary`:

- `useAiCommentary.ts` reads the lines of the current round once, then takes each `commentary` and `commentary:unavailable` event from the connection. Without a connection, it reads them again every five seconds while some are pending.
- `aiLines.ts` keeps one line per ball and `through`: the commentary number up to which nothing is missing. A number beyond `through + 1` means a gap, and the lines are read again. When the connection has to be made again, `commentarySince` is `through`.
- `Commentary.tsx` shows each line under its delivery, marked "AI", with "Being written…" while it is pending and "Not available for this ball." when it is unavailable. Screen readers hear which ball a line belongs to.

**AI innings summaries ride on the same connection.** The match page adds `summaries` to the topics of the match's connection. The parts are in `features/summaries`:

- `useInningsSummaries.ts` keeps, for each closed innings, only what the match does not say: the status, the highlights and `summarySeq`. While the page is connected, the connection alone tells it about an innings that ends. `liveFeed.ts` reports each innings that a score shows over for the first time (`onInningsEnd`), before that score, and the card says at once that the summary is being written. The `innings:summary` or `innings:summary:unavailable` event then settles it. The API is not asked, so the end of an innings sends no burst of requests from every page that follows the match. The API is read only for what the connection cannot bring:
  - the innings that were over when the page was opened;
  - those that the first score after connecting shows over, because they, and their summaries, may have been finished before the connection opened;
  - the pending ones again once a connection opens, because a summary finished before it is not sent over it;
  - the pending ones every five seconds while there is no connection.

  A summary that is ready or unavailable is never read again, and never replaced by an answer that was on its way when it arrived. After a lost connection, `summarySince` is the newest number the page has.

- `summaryCards.ts` lists the closed innings, newest first, with their team, name and final score, all from the match.
- `InningsSummaries.tsx` shows each innings as a card above its scorecard, marked "AI summary": the three highlights, "Writing three highlights from the scorecard…" while it is pending, "No AI summary is available for this innings." when it is unavailable, and a way to try again if it could not be read. A status region tells screen readers when a summary arrives.

**Ask the Match** is a page of its own (`/ask`, with `?match=` for a match). `useAskTheMatch.ts` sends the questions and keeps the conversation of each match for the browser session; a failed question is asked again in its place. `suggestions.ts` suggests only questions that the match data can answer at that moment, and `askProblem.ts` turns each refusal into a message, with a countdown after 429. The answer says whether it came from the match data or the data did not hold it.

**Logging in leads back.** The login page returns to the page that sent the visitor there, for example to the predictions of a match.

**Match filters live in the address**, so a filtered list can be shared, reloaded and linked to.

**A service worker, in production builds only.** [`service-worker-plugin.ts`](frontend/service-worker-plugin.ts) compiles `src/sw/sw.ts` after each build, with the list of the build's files and a version made from their contents.

- It serves the build's files from the cache of that build and pages from the network, or the cached `index.html` when there is none. It never handles `/api`, `/ws`, other origins or anything but `GET`, so no response of the API is ever cached.
- A new version takes over at once and deletes the caches of the old one, and the page offers **Reload**. `frontend/vercel.json` serves `/sw.js` and the manifest with `Cache-Control: no-cache`, so a new version is found at once.
- For a wicket alert, it checks the message by the same rules as the shared contract, written out by hand so that the worker stays about 3 KB, shows it with a tag for its ball, so that a repeated delivery replaces it, and opens the match when it is clicked, on this site only.

**The last score works offline.** `useOfflineScorecardKeeper` watches the query cache and saves each match the page receives, reduced field by field to its public facts, in `localStorage` (`features/offline`). Pages show that copy only when the API cannot be reached and they have no score of their own; it is never written into the query cache, so it can never replace a newer score. Offline, scores in memory are marked "Not updating". When the network returns, the queries and the live connection fetch the current score.

**Wicket alerts are turned on in the notifications panel** (`features/push`). Permission is asked for only after the fan turns the switch on. The page gets the server's public key from the API, so no key is part of the build, subscribes the browser and gives the subscription to the API.

## Scaling limits and trade-offs

Each part below separates what the code does now (**Built**) from changes that would help at a larger scale but are not part of the code (**Recommended, not built**).

### Database growth from the ball history

**Built.** The demo match never stops, and every ball is a row: about 34,500 a day at one ball every 2.5 seconds, each with one row of AI commentary, and one summary for each innings. Nothing is deleted automatically. [docs/database.md](docs/database.md#old-rounds-of-the-demo-match) has a statement that deletes the balls of old rounds and is safe while the match runs; the innings stay, so nobody loses points. `GET /api/matches/:id/balls?since=` has no limit, because a client must be able to trust that nothing is missing. The server streams it in pages of 500, and live replays read blocks of up to 500 balls, so a long history costs time and network, not server memory.

**Trade-off.** A client that asks for `since=0` on a long-running server gets the whole history, by design.

**Recommended, not built.** Run the clean-up on a schedule, or partition the balls by round, and watch the size of the database.

### Redis outage: fallback to database polling

**Built.** Redis carries only notices that something has changed, and holds nothing that matters. When it is down, notices are dropped, not queued, and each process finds every change by polling PostgreSQL every half second, so clients of the other processes get it up to about half a second later (measured P50 248–270 ms, at most 559 ms). Scoring, the chat and the AI never wait for Redis. Each process reconnects by itself, and listened to Redis again 1.30–1.34 seconds after it came back. One process needs no Redis at all. See [Several server processes](#several-server-processes).

**Trade-off.** The half-second poll runs whether Redis is up or not, as the safety net for lost notices. It costs each process a few small queries twice a second, however many clients it has. It grows with the number of processes, not of clients.

**Recommended, not built.** Alert on the Redis lines in the logs, which name the kind of problem and never the address or password.

### AI provider quotas and latency

**Built.** Every AI feature uses Groq, and none of them holds up a ball: commentary and summary jobs are stored with the ball and the model is asked after the ball has been sent. When the model fails or the quota runs out, commentary and summaries wait, and those that cannot be written in time are marked unavailable instead of being made up. Ask the Match answers 503 or "I can't verify that from the available match data.", and the chat posts nothing, because its moderation fails closed. The adapter reads Groq's rate-limit headers and waits instead of collecting 429s. Summaries leave the last 20 requests of the day to Ask the Match.

**Limits.** Groq's free plan allowed 100 requests a day and 8,000 tokens a minute on each model for the key used in development (22 December 2026), far below one request per ball at about 24 balls a minute. With `AI_COMMENTARY_MIN_INTERVAL_MS=12000`, lines come 10 to 25 seconds after their ball; without it, the daily quota lasts minutes. Summaries were stored 0.8 to 0.9 seconds after their innings ended in the measured run. The Ask model's timeout is 8 seconds, and a fan waits at most about 10 seconds for moderation. [docs/ai.md](docs/ai.md#limits-of-groqs-free-plan) has the numbers.

**Recommended, not built.** For a public competition with commentary on every ball, use Groq's paid plan, as [docs/ai.md](docs/ai.md#known-limitations) says, and watch the quota that the rate-limit headers report.

### WebSocket connections and horizontal scaling

**Built.** Plain WebSocket and Socket.IO share `/ws`. Socket.IO's long polling is off, so no sticky sessions are needed: a client may reconnect to any process with its cursors and gets what it missed first. A slow client delays only itself, long replays share their work and run two blocks at a time, input above 4 KB closes the connection, and clients are pinged every 25 seconds.

**Measured.** On one laptop with no network in between: 50 clients for 45 seconds with no ball missing and a P99 delay of 33 ms; 50 clients that each lost their connection about every 8 seconds, with nothing missing; 10 clients with a P99 of 152 ms while 50 others replayed 20,000 balls each; and two processes with Redis and 52 clients, with a ball P99 of 24–35 ms. No larger number of connections has been measured, and a public deployment adds its network delay.

**Per process.** The login and signup limits are counted in memory, so each process allows that many attempts. The moderation cache is per process. The chat and Ask limits are in PostgreSQL and shared. Each process has its own PostgreSQL connection pool, whose size is not set in code, so the database's connection limit bounds how many processes can run.

**Recommended, not built.** Run `npm run test:load -- --url <public address>` against the deployment with more clients, move the login limits to PostgreSQL or Redis before running many processes, and size the connection pools against PostgreSQL's limit.

### Push notifications

**Built.** Each process sends up to 8 messages at a time, and a slow push service never holds up a ball. It can hold up other alerts, because it may take all 8 places for up to 20 seconds. A wicket goes to at most 5 browsers of each fan for a match, and each fan can change their subscriptions 10 times a minute.

**Limits.** Nothing measures how many subscribers one process can reach in a useful time, and a match with many thousands of them would need more messages at a time. A delivery is one row, written once when it is handed out and at least twice more, so the load on the database grows with subscribers times wickets.

**Recommended, not built.** Watch the counts in `wicket_alerts` and the log lines about push services, and delete old rows of that table together with the balls of old rounds. Finished deliveries are already deleted after a day.

### One simulated match, and operations

**Built.** The demo match is the one simulated match, created by a migration. The simulator bowls every match whose simulation is running, one ball each per interval, and a lease in PostgreSQL lets only one process bowl a match. A process that shuts down gives the lease back; if one crashes, another takes over when the lease runs out, after twice the interval. The running state is stored in the database, so the match carries on after a restart. Only an administrator can start or pause it, and there is no default administrator: one is made with `npm run user:set-role` by somebody who can reach the database.

**What can be observed now.** `GET /api/health` says that the process is up and that the database was reachable when it started; it does not check the database on each request. The logs report a lasting simulator problem once and again when it is solved, a Redis problem once and `Works again`, and Groq failures by kind, never with the key, the prompt or the answer. There is no metrics endpoint.

**Recommended, not built.** An outside check that calls `/api/health` and also sees `lastSequence` of `GET /api/matches/demo` rise, because a process can be up while no ball is bowled; alerts on the simulator and Redis log lines; and a watch on the database size and the Groq quota.

## Tooling decisions

| Decision                                         | Reason                                                                                                                                             |
| ------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| TypeScript 6.0, not 7                            | `typescript-eslint` and the Nest CLI do not support TypeScript 7 yet                                                                               |
| ES modules everywhere                            | NestJS 12 and React Router 8 are published only as ES modules                                                                                      |
| Jest with `--experimental-vm-modules`            | Jest needs this Node.js flag to run native ES modules                                                                                              |
| SWC to compile tests                             | Fast, and supports Nest's decorator metadata. It does not check types, so `npm run typecheck` covers test files                                    |
| `rate-limiter-flexible`, not `@nestjs/throttler` | `@nestjs/throttler` is still CommonJS, which Jest cannot load together with NestJS 12 on Node.js 22. The library can also count only failed logins |
| Strict peer dependencies (`.npmrc`)              | Incompatible versions fail at install time, even if a developer's global npm settings are looser                                                   |
