# Testing

| Suite                    | Command                       | Needs                                        | Covers                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ------------------------ | ----------------------------- | -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Unit, component and HTTP | `npm test`                    | Nothing                                      | Contracts, scoring rules, simulated deliveries, environment validation, password hashing, `GET /api/health`, routing, sign-in flows, filters, predicting, the chat's replay, moderation adapter and policy, the chat page, the AI commentary checker and grounding, the Groq language model adapter, Ask the Match's direct answers and answer checks, AI lines and the Ask page, the facts of an innings, the innings summary checker and its cards, every state of each view, colour contrast |
| Integration              | `npm run test:integration`    | `TEST_DATABASE_URL`                          | Migrations, table constraints, signup, login, tokens, roles and rate limits on the full API, match data, ball history, the simulator, live updates over real connections, predictions and the leaderboard, the fan chat over HTTP and live connections, AI commentary jobs and their delivery, AI innings summaries from the job to the live client, Ask the Match on known balls                                                                                                               |
| Real Redis               | `npm run test:redis`          | `REDIS_SERVER`, `TEST_DATABASE_URL`          | Servers joined by a real Redis server that the tests start, stop the hard way and start again: every kind of change crosses over, nothing is lost or repeated while Redis is down, a restart of one server, and logs without the password, address or port. See [below](#several-server-processes)                                                                                                                                                                                              |
| Several processes        | `npm run test:multi-instance` | `REDIS_SERVER`, `TEST_DATABASE_URL`, a build | Two API processes, real Redis, one database and 52 clients, through moving clients, a Redis outage and a crashed server. See [below](#several-server-processes)                                                                                                                                                                                                                                                                                                                                 |
| Load                     | `npm run test:load`           | A server with a running match                | Many clients at once: completeness, order and delay. See [below](#load-test)                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Chat load                | `npm run test:load:chat`      | A server whose moderation can answer         | Many clients follow the chat while fans post. See [below](#chat-under-load)                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Real moderation          | `npm run moderation:verify`   | `GROQ_API_KEY`                               | Groq's model decides seven sample messages as expected. See [docs/chat.md](chat.md#setting-it-up)                                                                                                                                                                                                                                                                                                                                                                                               |
| AI load                  | `npm run test:load:ai`        | A server with a running match                | Many clients follow balls and AI commentary while fans ask questions. See [below](#ai-under-load)                                                                                                                                                                                                                                                                                                                                                                                               |
| Real AI                  | `npm run ai:verify`           | `GROQ_API_KEY`                               | Groq's commentary, summary and Ask models answer sample deliveries, an innings and questions, and pass the checks. See [docs/ai.md](ai.md#setting-it-up)                                                                                                                                                                                                                                                                                                                                        |
| End to end               | `npm run test:e2e`            | `TEST_DATABASE_URL`, Playwright browser      | Production builds of both applications in desktop and mobile Chromium: navigation, signup, login, following the demo match while it is played, live updates with and without a connection, a prediction from signup to its result, the fan chat, AI lines under their deliveries, AI innings summaries arriving by themselves, Ask the Match, and page widths from 320 to 1920 px                                                                                                               |

To run one workspace's tests, add `-w`, for example `npm test -w @krikbuzz/frontend`.

## Scoring and the simulator

| What must hold                                                                                            | Where it is tested                                |
| --------------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| Every kind of delivery, wicket and end of an innings, and a scorecard worked out by hand                  | `backend/src/scoring/*.spec.ts`                   |
| Simulated matches always follow the rules and show every kind of delivery                                 | `backend/src/simulator/simulate-delivery.spec.ts` |
| The tables refuse impossible rows and repeated sequence numbers                                           | `match-tables.spec.ts`                            |
| Totals, statistics and history agree with each other and with sums made in SQL, across innings and rounds | `matches.spec.ts`                                 |
| Start, stop, restart, errors, and several server processes at once                                        | `simulator.spec.ts`                               |

The last three are integration tests in `backend/test/integration`. They bowl a ball every 20 milliseconds, so whole matches take seconds.

## Live updates

| What must hold                                                                                                                     | Where it is tested                               |
| ---------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| The replay protocol: races between replay and new balls, lost announcements, database errors, slow clients, deleted balls          | `backend/src/live/match-channel.spec.ts`         |
| The contract on real connections, for plain and Socket.IO clients: subscriptions, tokens, malformed addresses, order, reconnection | `live.spec.ts`                                   |
| 50 clients at once, and new balls arriving in time while others replay a long history                                              | `live.spec.ts`                                   |
| Balls that are not committed, or rolled back, are never sent                                                                       | `live.spec.ts`                                   |
| Two server processes on one database, and a restart                                                                                | `live-processes.spec.ts`                         |
| The use of Redis, its failure and its return, against a small stand-in (`fake-redis.ts`, versions 2 and 3 of the protocol)         | `live-redis.spec.ts`                             |
| The same and more against a real Redis server; the logs never name its address, port or password                                   | `backend/test/redis/real-redis.spec.ts`          |
| Two separate API processes, real Redis and 52 clients through failures                                                             | `backend/test/load/multi-instance-test.ts`       |
| A Redis problem is described without the address, port or password                                                                 | `backend/src/live/redis.spec.ts`                 |
| The client: reconnection from the last number, repeated balls, an expired login                                                    | `frontend/src/features/matches/liveFeed.test.ts` |
| Pages: no polling while connected, polling without a connection, gaps, late answers                                                | `frontend/src/app/matches.test.tsx`              |

One test in `match-channel.spec.ts` plays 60 random stories: balls, clients that come and go, slow clients, lost announcements and database errors, all at the same time. Each must end with every client having every ball once and in order. The random numbers have a seed, so a failure can be repeated.

## Predictions

| What must hold                                                                                                                                                                                                                                    | Where it is tested                                                                         |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Every bucket is accepted; duplicates, invalid innings and overs, unknown fields, visitors and administrators are not                                                                                                                              | `predictions.spec.ts`                                                                      |
| An over closes with its first ball, also a wide, and in the right order when ball and submission arrive together                                                                                                                                  | `predictions.spec.ts`, "locking"                                                           |
| The first over of a match, of the second innings and of the next game is open until its first ball; the second innings only once its game has begun; nothing for a match that is not played again; one call per fan, and none from administrators | `predictions.spec.ts`, "the first over of an innings or a game"; `innings-up-next.spec.ts` |
| All points for each combination, over a whole match and against sums made in SQL; nothing twice, nothing for an over that was cut short                                                                                                           | `predictions.spec.ts`, "scoring"                                                           |
| The rank of equal points, pages, disabled accounts, and nothing private in the answer                                                                                                                                                             | `leaderboard.spec.ts`                                                                      |
| Each event once, after the commit, and personal parts only to their owner; also on a second server process                                                                                                                                        | `live-predictions.spec.ts`, `prediction-channel.spec.ts`                                   |
| Which overs the page offers, and what it makes of each event                                                                                                                                                                                      | `frontend/src/features/predictions/*.test.ts`                                              |
| The page: every refusal, an expired login, a lost connection, locking and scoring without a request                                                                                                                                               | `frontend/src/app/predictions.test.tsx`                                                    |
| The real thing: a visitor signs up, calls an over and gets the points that the stored balls add up to                                                                                                                                             | `frontend/e2e/simulator.spec.ts`                                                           |

Tests of two kinds cover the race between a ball and a submission. The first kind holds one transaction open, to see that the other one waits and then decides correctly, for the first ball of a match and for the first ball of the next game. The second kind lets 24 fans submit while the ball comes at another moment each time: for 12 overs in a row, and for the first over of both innings of four games in a row. Every prediction that was accepted must be older than the first ball of its over, and belong to the game it was meant for.

## Fan chat

| What must hold                                                                                                                                                                            | Where it is tested                                         |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| The contracts: text rules (empty, spaces, invisible and control characters, 280), the query, the live topic and `chatSince`                                                               | `packages/shared/src/chat.spec.ts`, `live.spec.ts`         |
| Posting: the sender and time from the server, numbers from 1 for each match, fields that may not be sent, markup kept as text, nothing private shown                                      | `chat.spec.ts`, "POST"                                     |
| Who may post: visitors, invalid tokens, disabled accounts and administrators are refused; invalid and unknown match IDs; bodies over 16 KB                                                | `chat.spec.ts`, "POST"                                     |
| Reading: open to visitors, oldest first, `before`, `after`, chats of matches kept apart                                                                                                   | `chat.spec.ts`, "GET"                                      |
| Repeated requests: once however often sent, also at the same moment; not counted twice; a key reused for another text                                                                     | `chat.spec.ts`, "repeated requests"                        |
| Rate limit: 5 accepted and the sixth refused with `Retry-After`; the window passing and sliding; a new login, another tab, another process; 12 at once                                    | `chat.spec.ts`, "rate limit"                               |
| Moderation on the full API: 422 with the documented body; a blocked message is stored without a number, never listed and never sent; the log has its category, not its text               | `chat.spec.ts`, "moderation"; `live-chat.spec.ts`          |
| Fails closed: a timeout, an error, an unreadable answer and an unexpected exception all give 503 and store nothing; no key configured                                                     | `chat.spec.ts`, `moderation.service.spec.ts`               |
| The Groq adapter: the request it sends, reading answers, one retry, timeouts, a refused key, no key or text in errors, `GROQ_BASE_URL` ignored                                            | `backend/src/moderation/groq-moderator.spec.ts`            |
| The key, the text and Groq's answer never reach the log or the response, also when Groq's error repeats the key                                                                           | `chat.spec.ts`, "the real Groq adapter"                    |
| The cache, at most 8 checks at a time, the queue limit, the pause after failures                                                                                                          | `moderation.service.spec.ts`                               |
| The policy: what the model is told, and reading its answers, also Llama Guard's                                                                                                           | `moderation-policy.spec.ts`                                |
| The replay: order, nothing twice, history longer than memory, coming back, deleted messages, failed reads, slow clients, missed announcements                                             | `backend/src/live/chat-channel.spec.ts`                    |
| Live delivery: visitors and fans, matches kept apart, no chat without `include=chat`, blocked messages never sent, many messages at once to every client in order                         | `live-chat.spec.ts`                                        |
| Reconnection: `chatSince`, a long replay while new messages arrive, a `chatSince` beyond the newest, another process without Redis, a restart                                             | `live-chat.spec.ts`                                        |
| The chat does not hold up the balls: 20 fans post as fast as allowed while the match is played, and every ball arrives within a second                                                    | `live-chat.spec.ts`                                        |
| The client: `chatSince` when connecting again, repeated messages, the log's order, gaps and its limit of 1,000                                                                            | `liveFeed.test.ts`, `frontend/src/features/chat/*.test.ts` |
| The panel: loading, empty, error, connection states, scrolling to the latest, earlier messages, markup as text, every refusal and the countdown                                           | `frontend/src/features/chat/ChatPanel.test.tsx`            |
| The page: live once, unread count, gaps, deleted numbers, polling without a connection, posting with a key and again after a lost answer, 401, 403, 422, 429, 503                         | `frontend/src/app/chat.test.tsx`                           |
| In the browser: a fan posts and a visitor sees it; 422, 503 and 429 with its countdown; a lost connection without REST; only the keyboard; the score beside the chat on desktop and phone | `frontend/e2e/chat.spec.ts`                                |

**No test calls Groq.** Unit tests give the adapter recorded answers in place of the network. Integration tests use a test moderator that blocks any text with `BLOCKME`, and the browser tests start the API through `backend/test/e2e/api-server.js`, whose moderator also fails on `OUTAGE`. So the tests need no key, cost nothing, and decide the same way every time. Whether Groq's model decides correctly is checked only by `npm run moderation:verify`, with a real key.

## AI commentary

| What must hold                                                                                                                                                                                                                                                          | Where it is tested                                                                                          |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Every committed ball gets exactly one job, in the ball's transaction; a ball that is rolled back gets none; the table refuses a second line for a ball                                                                                                                  | `commentary.spec.ts`, "jobs"                                                                                |
| Two workers never take the same job; the jobs of a process that died are taken over after the lease                                                                                                                                                                     | `commentary.spec.ts`, "jobs"                                                                                |
| A checked line for every ball, from the ball's data alone, numbered without gaps; the instructions call the data data                                                                                                                                                   | `commentary.spec.ts`, "writing"                                                                             |
| Balls are scored and sent on time while the model does not answer at all                                                                                                                                                                                                | `commentary.spec.ts`, "keeps scoring and publishing balls while the model does not answer"                  |
| A temporary failure is tried again; a refusal (401) ends at once as unavailable; invalid answers and rejected lines are tried again, then given up; nothing is invented                                                                                                 | `commentary.spec.ts`, "writing"                                                                             |
| Out of quota: nobody asks, and balls that grew too old are given up on; no key: every ball unavailable; spacing out requests writes the waiting balls together                                                                                                          | `commentary.spec.ts`, "writing"                                                                             |
| A line is sent only after its commit, never before its ball on the same connection, once each, also after a reconnection with `commentarySince`; clients without `include=commentary` get exactly what they got before                                                  | `commentary.spec.ts`, "live delivery"                                                                       |
| `GET /api/matches/:id/commentary`: ball order, pending lines, `since`, 404                                                                                                                                                                                              | `commentary.spec.ts`, "GET"                                                                                 |
| The checker: invented reactions, crowds, injuries, intentions, umpires, statistics, conditions, other deliveries, shots, places and fielders; unknown names and numbers; wickets, fours and sixes that did not happen; players mixed up; more than one sentence; markup | `backend/src/commentary/commentary-check.spec.ts`                                                           |
| Numbers in words and ordinals, names, the scorer's notes without their lead                                                                                                                                                                                             | `backend/src/ai/grounding.spec.ts`, `commentary-check.spec.ts`                                              |
| The Groq adapter: the request, strict JSON, timeouts, 429 with its wait, quota from the headers, which failures are temporary, no key or text in errors                                                                                                                 | `backend/src/ai/groq-language-model.spec.ts`                                                                |
| The replay of lines: order, nothing twice, holding a line until its ball has been sent                                                                                                                                                                                  | `backend/src/live/commentary-channel.spec.ts`                                                               |
| The client: `commentarySince` when connecting again, repeated lines, gaps, pending and unavailable lines                                                                                                                                                                | `liveFeed.test.ts`, `frontend/src/features/commentary/aiLines.test.ts`, `frontend/src/app/matches.test.tsx` |
| The feed shows each line under its delivery, with a label for screen readers, and pending and unavailable lines without blocking the feed                                                                                                                               | `frontend/src/pages/views.test.tsx`                                                                         |
| In the browser: every ball of a played match gets one line, shown under its delivery, sent after its ball and once; no sideways scrolling                                                                                                                               | `frontend/e2e/simulator.spec.ts`                                                                            |

## Innings summaries

The integration tests ([`innings-summary.spec.ts`](../backend/test/integration/innings-summary.spec.ts)) bowl known innings: 16 balls that bowl a side out for 16, and a chase of three sixes that wins by 10 wickets.

| What must hold                                                                                                                                                                                                                                                                                                                                  | Where it is tested                                                                                       |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| No job while the innings goes on; exactly one job when it ends, with the ball that ended it, in that ball's transaction; one for each innings; a repeated end and a rolled-back last ball give no second job and no job                                                                                                                         | `innings-summary.spec.ts`, "jobs"                                                                        |
| Two processes that want the same job: one wins, and the summary is settled once; the job of a process that died is taken over after the lease                                                                                                                                                                                                   | `innings-summary.spec.ts`, "jobs"                                                                        |
| Three checked highlights from the facts of the innings alone, with the provider and the model; the chase with its result                                                                                                                                                                                                                        | `innings-summary.spec.ts`, "writing"                                                                     |
| A rejected answer is asked for again and nothing made up is stored; after three, the innings has no summary; a timeout or an outage is tried again, waiting longer each time; a refusal (401) ends at once; while the quota is used up, nobody asks                                                                                             | `innings-summary.spec.ts`, "writing"                                                                     |
| Balls are scored, the next innings is played and the match ends while the model does not answer at all                                                                                                                                                                                                                                          | `innings-summary.spec.ts`, "keeps scoring while the model does not answer"                               |
| One summary however many processes there are; after a restart, the summaries of a server that stopped are finished, numbered without gaps                                                                                                                                                                                                       | `innings-summary.spec.ts`, "writing"                                                                     |
| The table refuses a second summary of an innings, an innings of another match, a ball that does not exist, two or four highlights, empty, long or non-text titles and descriptions, a ready summary without highlights, number or model, highlights on one that is not ready, a claim without a lease                                           | `innings-summary.spec.ts`, "constraints"                                                                 |
| `GET /api/matches/:id/innings/:inningsId/summary`: in progress, pending, ready (checked against the shared schema), unavailable, 404 for another match's innings, an unknown innings and an unknown match, 400 for IDs that are not UUIDs, `Cache-Control: no-cache`                                                                            | `innings-summary.spec.ts`, "the API"                                                                     |
| Over WebSocket and Socket.IO: a summary is sent once it is stored, after the ball that ended its innings, once; nothing while the innings goes on; held back until the client has that ball; the unavailable event; a client that was away gets every summary it missed, once each; clients without `include=summaries` get nothing new         | `innings-summary.spec.ts`, "live"                                                                        |
| Without a model, every innings is marked unavailable and the match still ends                                                                                                                                                                                                                                                                   | `innings-summary.spec.ts`, "AI innings summaries without a model"                                        |
| The facts agree with the scoring engine: total, how the innings ended, leaders, partnerships, fall of wickets, scoring periods, the over that cost most, the chase; nothing for an innings that has not ended                                                                                                                                   | `backend/src/summaries/innings-summary-context.spec.ts`                                                  |
| The checker: two or four highlights, long and empty text, markup, speculation, reactions, momentum, intentions, details the data does not hold, allegations, text about the AI, unknown names and numbers, numbers given to the wrong player, highlights without a fact, two highlights about the same fact, names that are really instructions | `backend/src/summaries/innings-summary-check.spec.ts`                                                    |
| The request: the facts as untrusted data apart from the instructions, the answer's JSON schema, an answer that follows an instruction planted in the data turned down, failures passed on to the worker, retry delays that grow up to five minutes                                                                                              | `backend/src/summaries/innings-summary.service.spec.ts`                                                  |
| The reserve of requests for Ask the Match: summaries pause at it, and not above it                                                                                                                                                                                                                                                              | `backend/src/ai/groq-language-model.spec.ts`                                                             |
| The client: `summarySince` when connecting again, each event once; a settled summary never goes back to pending; an innings the page has not read is left to the API; cards only for innings that are over, newest first, with their team and score                                                                                             | `frontend/src/features/matches/liveFeed.test.ts`, `frontend/src/features/summaries/summaryCards.test.ts` |
| The card: three highlights marked as AI, the final score for screen readers, pending, unavailable and error states, trying again with the keyboard, model text never rendered as markup                                                                                                                                                         | `frontend/src/features/summaries/InningsSummaries.test.tsx`                                              |
| The match page: a summary arrives over the live connection, one finished before connecting is read, a stored one is read once, unavailable and failed reads                                                                                                                                                                                     | `frontend/src/app/matches.test.tsx`, "innings summaries"                                                 |
| In the browser: the demo is played until an innings ends; its card says the summary is being written, then shows the same three highlights as the API, without a reload; the event comes once, after the innings has closed; no sideways scrolling on a phone; a settled summary is read once; the heading outline                              | `frontend/e2e/innings-summary.spec.ts`                                                                   |

## Ask the Match

The integration tests bowl a known sequence of balls, then compare every number in the answers with SQL over the stored balls.

| What must hold                                                                                                                                                                                    | Where it is tested                                                               |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| The context agrees with SQL: totals, run rates, extras, batters, bowlers, economy, fall of wickets                                                                                                | `ask.spec.ts`, "builds a context whose numbers agree with SQL"                   |
| Current score, top scorer, most wickets, run rate, overs, extras, a player by name: answered from the data, without the model                                                                     | `ask.spec.ts`, "with known balls"                                                |
| No target in the first innings; no score before the first ball                                                                                                                                    | `ask.spec.ts`                                                                    |
| Injuries and the winner: refused or "cannot be known", without the model                                                                                                                          | `ask.spec.ts`                                                                    |
| Prompt injection, a question that claims another score, markup                                                                                                                                    | `ask.spec.ts`, `ask-intents.spec.ts`                                             |
| Open questions: the context and the question go as data; a checked answer comes back; what the data does not hold is not verified                                                                 | `ask.spec.ts`, "questions that go to the model"                                  |
| A timeout, a provider error and a used-up quota give 503 and nothing invented; direct answers go on meanwhile                                                                                     | `ask.spec.ts`, "questions that go to the model"                                  |
| Signed-in users only, administrators too; malformed and unknown match IDs; empty, blank and long questions, control characters, other fields; 10 a minute, then 429                               | `ask.spec.ts`, "requests"; `packages/shared/src/chat.spec.ts` for the text rules |
| The answer check: unknown numbers and names, numbers under the wrong label, a chase that does not exist, speculation, injuries, markup                                                            | `backend/src/ask/ask-intents.spec.ts`                                            |
| The page: suggestions from the data, every error, the countdown after 429, asking again in place, conversation kept for the session                                                               | `frontend/src/features/ask/*.test.ts`, `views.test.tsx`                          |
| In the browser, desktop and phone: a visitor is asked to log in; a fan gets the same answers as the API, from code and from the model; a failure and asking again; an attempt at prompt injection | `frontend/e2e/ask.spec.ts`                                                       |

**No automated test calls Groq.** Integration tests use a scripted model (`fake-language-model.ts`) that writes plain lines and three plain highlights from the facts it is sent, and can be told to hang, fail or answer nonsense. The browser tests use the API from `backend/test/e2e/api-server.js`, whose model repeats the facts it is sent and fails on `OUTAGE`. Whether Groq's real models do their job is checked by `npm run ai:verify`, `npm run test:load:ai` and the runs listed in [ai.md](ai.md#what-has-been-verified).

## Load test

`npm run test:load` connects 50 clients to a running server, half of them plain WebSockets and half Socket.IO. It follows the match for a minute and then compares what each client received with the ball history of the REST API. It fails if a ball is missing, repeated or out of order, if the server drops a connection, or if a new ball takes a second or longer.

Start the simulation first, then:

```sh
npm run test:load
npm run test:load -- --url https://krikbuzz.example.com --seconds 120
npm run test:load -- --since 0 --drop-every 8
```

| Option         | Default                 | Meaning                                                                                   |
| -------------- | ----------------------- | ----------------------------------------------------------------------------------------- |
| `--url`        | `http://localhost:4000` | The server. Only its protocol, host and port are used                                     |
| `--match`      | `demo`                  | The match to follow                                                                       |
| `--clients`    | `50`                    | How many clients                                                                          |
| `--seconds`    | `60`                    | How long to follow the match                                                              |
| `--since`      | The newest ball         | Where the clients start. `0` replays the whole history first                              |
| `--drop-every` | `0`                     | Each client loses its connection about this often, in seconds, and comes back. `0`: never |
| `--transport`  | `both`                  | `plain`, `socket.io` or `both`                                                            |

It only reads, so it can be used on a public server. The delay is the time from `bowledAt`, when the server began to store the ball, until the client has it. Between two computers it is only as exact as their clocks agree. "Between the first and the last client" does not depend on that.

### Results

Measured on 21 December 2026 on one Windows 11 laptop that ran the server, PostgreSQL and all clients, so without any network in between. The server was the production build, with a ball every 2.5 seconds. A public server will add its network delay.

| Test                                                                      | Missing, repeated or out of order | Delay of new balls: half / 99% / longest |
| ------------------------------------------------------------------------- | --------------------------------- | ---------------------------------------- |
| 50 clients for 45 seconds                                                 | 0 of 900                          | 14 / 33 / 34 ms                          |
| 50 clients from ball 0, each losing its connection about every 8 seconds  | 0 of 45,650                       | 8 / 21 / 21 ms                           |
| 10 clients, while 50 others replay 20,000 balls each (1,000,500 messages) | 0                                 | 16 / 152 / 152 ms                        |

### Predictions under load

Measured on the same laptop, with 500 fans who all submit at the same moment, once in each over, while 60 clients follow the match (30 of them logged in). The match already had 500,000 scored predictions by 5,000 players.

| What                                                    | Result                                                                    |
| ------------------------------------------------------- | ------------------------------------------------------------------------- |
| Time between two balls (2,500 ms wanted, 3,000 allowed) | 2,516 ms at most                                                          |
| Delay of new balls: half / 99% / longest                | 7 / 36 / 37 ms                                                            |
| Answer to a submission: half / 95% / longest            | 1.2 / 2.0 / 2.2 seconds, so about 230 a second                            |
| Submissions accepted or refused with 409                | All of them. None was stored after the first ball of its over, none twice |
| Events that reached a client twice, or not at all       | 0                                                                         |
| The leaderboard query over all 500,000 predictions      | 0.15 seconds                                                              |

A fan who submits alone gets an answer within 20 milliseconds. In such a rush, some of those at the end of the queue come too late.

### Chat under load

`npm run test:load:chat` connects 50 clients to the chat of a match, half plain WebSockets and half Socket.IO, and lets 10 fans post as fast as the rate limit allows, all at the same moments. Then it reads the whole chat from the REST API and compares. It fails if a message is missing, repeated or out of order at any client, if a post is refused, if the server drops a connection, or if a new message takes a second or longer.

```sh
npm run test:load:chat
npm run test:load:chat -- --drop-every 5
```

| Option         | Default                 | Meaning                                                                                                    |
| -------------- | ----------------------- | ---------------------------------------------------------------------------------------------------------- |
| `--url`        | `http://localhost:4000` | The server                                                                                                 |
| `--match`      | `demo`                  | The match whose chat to use                                                                                |
| `--clients`    | `50`                    | How many clients follow the chat                                                                           |
| `--fans`       | `10`                    | How many fans post                                                                                         |
| `--seconds`    | `30`                    | How long the fans post                                                                                     |
| `--drop-every` | `0`                     | Each client loses its connection about this often, in seconds, and comes back with `chatSince`. `0`: never |
| `--transport`  | `both`                  | `plain`, `socket.io` or `both`                                                                             |

**It writes**: it signs up the fans and posts real messages. Each run uses 10 of the 20 sign-ups that one address may make in a minute. The messages go through the server's moderation, so against a server that uses Groq's free plan most of them would be refused with 503 and the test would fail. Use a test server, as below, or a paid plan.

Measured on 22 December 2026 on the same laptop, against the production build started by `backend/test/e2e/api-server.js`, so with the test moderator in place of Groq. The demo match was played at its normal speed, and `npm run test:load` followed it with 50 more clients at the same time.

| Test                                                        | Chat: missing, repeated or out of order | Chat: delay half / 99% / longest | Posts: answer half / 99% | Balls at the same time: missing, repeated or out of order, delay 99% |
| ----------------------------------------------------------- | --------------------------------------- | -------------------------------- | ------------------------ | -------------------------------------------------------------------- |
| 50 + 50 clients, 10 fans, 120 messages in 30 seconds        | 0 of 6,000                              | 6 / 22 / 25 ms                   | 26 / 64 ms               | 0 of 800, 25 ms                                                      |
| The same, each client losing its connection about every 5 s | 0 of 6,000, over 268 connections        | 6 / 18 / 22 ms                   | 30 / 45 ms               | 0 of 950 over 344 connections, 15 ms                                 |

These numbers leave out moderation. With Groq, each post also waits for the model, which this test has not measured.

### AI under load

`npm run test:load:ai` connects 50 clients with `include=commentary`, half plain WebSockets and half Socket.IO, follows the match, and asks a question every 8 seconds with the token in `ASK_TOKEN`. Then it waits for the last lines and compares what every client received with `GET /api/matches/:id/balls` and `GET /api/matches/:id/commentary`. It fails if a ball is late by a second or more, missing, repeated or out of order, if a line arrived twice, before its ball or not at all, or if the server dropped a connection.

```sh
ASK_TOKEN=<a fan's token> npm run test:load:ai -- --url http://localhost:4000 --seconds 120
```

| Option        | Default                 | Meaning                                          |
| ------------- | ----------------------- | ------------------------------------------------ |
| `--url`       | `http://localhost:4000` | The server                                       |
| `--match`     | `demo`                  | The match to follow                              |
| `--clients`   | `50`                    | How many clients                                 |
| `--seconds`   | `120`                   | How long to follow the match                     |
| `--settle`    | `120`                   | How long to wait afterwards for the last lines   |
| `--ask-every` | `8`                     | Seconds between two questions; needs `ASK_TOKEN` |
| `--transport` | `both`                  | `plain`, `socket.io` or `both`                   |

Measured on 22 December 2026 on the same laptop, against the production build **with a real Groq key**, `AI_COMMENTARY_MIN_INTERVAL_MS=12000` for the free plan, and the simulator bowling a ball every 2.5 seconds:

| What                                                      | Result                                          |
| --------------------------------------------------------- | ----------------------------------------------- |
| Balls in 120 seconds                                      | 49, to each of 50 clients                       |
| Delay of new balls: half / 95% / longest                  | 7 / 14 / 17 ms                                  |
| Balls missing, repeated or out of order; lost connections | 0                                               |
| Commentary jobs                                           | 49: 49 ready, 0 unavailable, 0 pending          |
| Line written after its ball: half / 95% / longest         | 9.2 / 23.0 / 24.6 seconds                       |
| Line received after its ball: half / 95% / longest        | 9.2 / 23.1 / 24.6 seconds, 2,450 lines received |
| Lines missing, repeated, or before their ball             | 0                                               |
| Ask, answered from the data: half / longest               | 25 / 77 ms, 12 questions, all 200               |
| Ask, explained by the model: half / longest               | 961 / 982 ms, 3 questions, all 200              |

The lines take seconds because of the free plan: requests are spaced 12 seconds apart, and a ball waits for the next request. The balls are not affected: they were as fast as without AI. The same day, `npm run test:load` with `AI_COMMENTARY=off` measured 24 balls in 60 seconds with a longest delay of 15 ms, and 0 missing over 297 connections with `--drop-every 10`.

## Several server processes

Two suites use a real Redis server, not a stand-in. Neither one starts without it: without `REDIS_SERVER` they fail, they do not skip. They start `redis-server` themselves, on a free port of 127.0.0.1, with a random password and nothing on disk, and give it its settings on standard input, so that the password is not in the list of processes.

`REDIS_SERVER` is the path of a `redis-server` program, version 7 or later. On Windows without Docker or WSL, use a Windows build of the Redis source (see [Running several API processes](../README.md#running-several-api-processes)). For example, in PowerShell:

```powershell
$env:REDIS_SERVER = 'C:\tools\redis\redis-server.exe'
npm run test:redis
npm run test:multi-instance
```

### Real Redis, in one process

`npm run test:redis` runs [`real-redis.spec.ts`](../backend/test/redis/real-redis.spec.ts): several complete servers in the test process, each with its own database connections and port, joined by the real Redis server.

| What must hold                                                                                                                                                |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Balls stored through either server reach the clients of the other within 400 ms, while the other does not look in the database at all: only Redis can tell it |
| Chat, predictions, AI commentary and innings summaries reach the other server; each of the five kinds of notice is seen passing through Redis                 |
| Redis is killed: balls arrive within a second through the database, chat goes on, each connection complains at most twice, and nothing is lost or repeated    |
| Redis comes back on the same port: every connection works again, Redis carries the notices again, and no connection logs a problem after that                 |
| Two servers that start while Redis is down work, and use Redis both ways once it is back, without a problem in their logs                                     |
| A server restarts while the other bowls: its clients come back with their cursors and get what they missed in order, then the new balls                       |
| A wrong password and a refused connection are logged as `Redis answered WRONGPASS` and `ECONNREFUSED`, without the address, port or password                  |

### Two processes

`npm run test:multi-instance` builds the API and runs [`multi-instance-test.ts`](../backend/test/load/multi-instance-test.ts). It starts a Redis server and two API processes (`test/e2e/api-server.js`: the production build, with Groq replaced as in the browser tests), resets the demo match in `TEST_DATABASE_URL`, and starts the simulator while only the first process runs, so that it holds the lease.

Before the clients connect, it checks authentication on both processes: a token from one works on the other, a bad token is refused over REST, WebSocket and Socket.IO, a fan may not start the simulator, and an account disabled in the database is refused by both at once.

Then 52 clients follow the match on both processes: half plain WebSocket and half Socket.IO, half signed in, all with `include=match,predictions,chat,commentary,summaries`. They connect with every cursor at 0, so that each asks for everything from the start; without `chatSince`, `commentarySince` and `summarySince`, a connection would start at the newest message, line and summary. Fans post chat messages and predictions through both processes all the time. Each phase lasts 20 seconds:

| Phase         | What happens                                                                                                        |
| ------------- | ------------------------------------------------------------------------------------------------------------------- |
| normal        | Nothing goes wrong                                                                                                  |
| clients move  | 10 clients leave their process and come back to the other one with their cursors                                    |
| Redis down    | Redis is killed. The processes find changes in PostgreSQL                                                           |
| Redis back    | Redis starts again on the same port, with the same password                                                         |
| server A down | The process that bowls is killed, as a crash would end it. The other takes over the bowling once the lease runs out |
| server A back | It starts again, and its clients come back to it with their cursors                                                 |

At the end the simulator is stopped through the other process and the AI work is left to finish. Then every client must have every stored ball, chat message, commentary line and innings summary exactly once and in order, and every prediction event from the time it was connected: predictions are not replayed, by design. The script reports missing, duplicated and out-of-order events, the P50, P95 and P99 delay of each kind in each phase, from the other process and from the same one, the replay times, how Redis recovered, and the gap when the bowling moved. It fails if anything was lost, repeated or out of order, if a stored sequence has a gap, if authentication failed, if a log line contains the Redis password, address or port or the signing key, if no ball was bowled while Redis was down, if a ball took a second or more under normal conditions, or the P99 of chat, commentary or prediction events did, if a client of the crashed process did not catch up after it came back, if any connection ended other than those of the crash, if a post failed with a server error, or if no innings ended. For a failure it names the clients that lack something, with what and when, and it lists the longest delays. A run that takes far longer than its phases stops with the phase it was stuck in. Options: `--clients`, `--interval` (of the simulator, 400 ms by default), `--seconds` (of each phase) and `--logs <folder>` for the output of all three processes.

## Integration tests

These apply and revert migrations, delete all users, and reset the demo match. They run only on a database whose name ends in `_test`, and they fail, not skip, when `TEST_DATABASE_URL` is missing. See [database.md](database.md) for setup.

## End-to-end tests

Install the browser once:

```sh
npx -w @krikbuzz/frontend playwright install chromium
```

`npm run test:e2e` builds everything, applies migrations to the test database, then starts the API on port 4100 and the web client on port 4173, so it can run next to `npm run dev`.

The tests create accounts and play the demo match. They therefore use `TEST_DATABASE_URL`, from the environment or `backend/.env`, and refuse a database whose name does not end in `_test`. Do not run them at the same time as the integration tests, which empty that database. The demo match is played at its normal speed, by the desktop project only.

**Waiting for the simulator.** The tests wait for a state, such as a ball being stored or shown, instead of expecting it within a fixed time; only a check that nothing happens, such as a paused match staying still, waits for a fixed time. A wait that needs the database allows what the product promises plus one wait for a PostgreSQL connection, which the API gives up to 5 seconds (`connectTimeoutMS`): opening one takes milliseconds, but has taken more than 4 seconds while browsers and servers were starting on the same machine. How far apart the balls were is checked on the times stored with them, which no slow read can change. The integration tests follow the same rule: `matches.spec.ts` reads the match's status after every ball to find the one that ends a round.

After those, `npm run test:e2e` runs `e2e/innings-summary.spec.ts` with a configuration of its own, [`playwright.summary.config.ts`](../frontend/playwright.summary.config.ts): the same API and client on ports 4101 and 4174, with a ball every 20 ms (`SIMULATOR_INTERVAL_MS=20`), so that an innings ends within a minute. It runs in desktop Chromium and checks the phone layout in a context of its own. To run only that test, use `npx -w @krikbuzz/frontend playwright test -c playwright.summary.config.ts` after a build.

The API for these tests is started by `backend/test/e2e/api-server.js`. It is the production build with Groq replaced: a test moderator, which blocks texts with `BLOCKME` and fails on texts with `OUTAGE`, and a scripted language model, which writes each ball's line from its facts ("Bowler to Striker, 4 runs."), answers open questions with the score it is sent, and fails on `OUTAGE`. It writes innings summaries from the facts it is sent too, after 4 seconds, so that the page can be seen waiting. It warns about all that when it starts, and it is never used outside the tests. The chat tests sign up three fans for each Playwright worker and the Ask tests one, because one address may sign up only 20 accounts a minute.

## Conventions

- Backend and shared tests are named `*.spec.ts`; frontend tests are named `*.test.ts` or `*.test.tsx`.
- Tests run as native ES modules. Import `describe`, `expect`, `it` and `jest` from `@jest/globals`. `jest.mock` does not work with ES modules; pass dependencies in, or use `jest.unstable_mockModule`.
