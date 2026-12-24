# Krikbuzz Live

A real-time cricket match centre, built as a TypeScript monorepo.

![The match centre, following the demo match](docs/screenshots/match-centre-desktop.jpg)

**Status: Phase 8, G2: AI innings summaries.** The server plays a simulated T20 match ball by ball, stores every delivery in PostgreSQL and sends it to everybody who follows the match. The interface shows the score, the scorecard and the commentary. Fans predict how many runs the next over will bring, and a leaderboard ranks them as soon as it is complete. Fans also talk in the live chat of each match, where an AI model checks every message before anybody sees it. An AI model writes a line of commentary for every ball from the stored facts of that ball, without ever holding up the ball, and fans can ask the match questions that are answered from its recorded data. When an innings ends, an AI model writes three highlights of it from its stored scorecard, checked against it before anybody sees them. The teams and players are invented, and the interface says so wherever the match is shown.

## Stack

| Area     | Technology                                                                                              |
| -------- | ------------------------------------------------------------------------------------------------------- |
| Frontend | React 19, Vite 8, Material UI 9, Redux Toolkit, TanStack Query, React Router 8, Axios, Socket.IO client |
| Backend  | NestJS 12, TypeORM 1, Socket.IO and ws; Redis is optional                                               |
| Database | PostgreSQL                                                                                              |
| Tests    | Jest, Supertest, Playwright                                                                             |

## Getting started

You need Node.js 22.22 or later in the 22.x line (or 24.11 and later), npm 10 or later, and PostgreSQL, either installed locally or through Docker.

1. Install dependencies from the repository root:

   ```sh
   npm ci
   ```

2. Create a database and user by following [docs/database.md](docs/database.md).

3. Copy `backend/.env.example` to `backend/.env`. Set `DATABASE_URL` and `JWT_SECRET`; the file explains how to generate the secret. For the fan chat, also set `GROQ_API_KEY` ([docs/chat.md](docs/chat.md#setting-it-up)).

4. Create the database schema:

   ```sh
   npm run migration:run
   ```

5. Start the API and the web client:

   ```sh
   npm run dev
   ```

Open <http://localhost:5173>. The footer shows **API online** once the client reaches the backend. You can also check the API directly:

```sh
curl http://localhost:4000/api/health
# {"status":"ok"}
```

## Watching the demo match

The database comes with one match, `demo`. It is not running at first, and only an administrator can start it.

1. Sign up at <http://localhost:5173/signup>.
2. Make that account an administrator. No new login is needed:

   ```sh
   npm run user:set-role -- you@example.com admin
   ```

3. Open <http://localhost:5173/matches/demo> and choose **Start simulation**.

A ball is bowled every 2.5 seconds. The match runs on the server, with or without a browser open. When it ends, it starts again, and it continues after a restart of the API. **Pause simulation** stops it.

[The match page](docs/screenshots/demo-match-desktop.jpg) shows the scorecard, the latest overs and the commentary. [An administrator](docs/screenshots/demo-match-admin-desktop.jpg) also sees the button.

Every ball is kept, which adds about 34,500 rows a day while the match runs. [docs/database.md](docs/database.md#old-rounds-of-the-demo-match) explains how to remove old ones.

## Predicting an over

Open <http://localhost:5173/predictions> while the demo match is running, and log in as a fan. An administrator cannot predict, because administrators start and pause the match. So use a second account, in another browser or a private window.

![Predictions: the call for the next over, results and the leaderboard](docs/screenshots/predictions-desktop.jpg)

1. Pick how many runs an over will bring: `0-5`, `6-10` or `11+`. The next two overs are open. When a game is over, those are the first two of the next one.
2. The prediction locks with the first ball of that over. It cannot be changed, before or after.
3. When the over is complete, the right range earns 10 points, the one next to it 3, and the other one 0.

Points add up over all rounds of the match. [ARCHITECTURE.md](ARCHITECTURE.md#predictions) has the exact rules, for example for an innings that ends in the middle of an over.

## Chatting during a match

Open a match, for example <http://localhost:5173/matches/demo>, and choose **Fan chat**. On a wide screen the chat opens beside the scorecard; on smaller ones it opens as a sheet over the page. The score and the current over stay at its top.

![The fan chat beside the demo match](docs/screenshots/chat-desktop.jpg)

On a phone, [the chat opens as a sheet](docs/screenshots/chat-mobile.jpg) with the score at its top.

- Everybody can read the chat. Posting needs a fan's account; administrators run the match and only read.
- A message has 1 to 280 characters, on one line. Each fan can post **5 messages in any 10 seconds**.
- **Every message is checked by an AI model before it is shown.** A message that breaks the rules is refused and nobody else sees it. If the model cannot be reached, nothing is posted at all; the chat says so and the fan can try again.
- New messages arrive as they are posted. After a lost connection, the chat brings the missed ones, in order and each once.

Moderation needs a Groq API key in `GROQ_API_KEY`. Without one, the chat can be read but every message is refused with 503. [docs/chat.md](docs/chat.md) explains the set-up, the model and what it costs.

## AI commentary and Ask the Match

Under each delivery of the commentary, an AI line describes the ball. It is written from the stored ball alone (bowler, striker, runs, extras, wicket, the score after it and the scorer's own notes) and checked against them before it is stored. A line that would add anything the data does not hold is thrown away.

![AI lines under the deliveries of the demo match](docs/screenshots/ai-commentary-desktop.jpg)

- The ball comes first. It is stored, scored and sent before its line is even asked for, so a slow or failing AI changes nothing about the match. The line follows seconds later; until then the feed says "Being written…".
- If no line can be written, the feed says "Not available for this ball." Nothing is made up instead.
- On a phone, [the lines sit under the deliveries in the same way](docs/screenshots/ai-commentary-mobile.jpg).

**Ask the Match** (<http://localhost:5173/ask>) answers questions about a match, such as "Who is the top scorer?" or "How many runs do they need?". Scores, rates and leaders are worked out by the application from the stored balls, and those questions are answered without an AI model at all. Other questions go to a model that may only explain the same data, and its answer is checked before anybody sees it. Questions about injuries, the future or anything the data does not hold are answered with "I can't verify that from the available match data." Asking needs an account: 10 questions in any 60 seconds.

![Ask the Match with an answer from the scorecard and one explained by the model](docs/screenshots/ask-desktop.jpg)

Both use the Groq key of the chat. On Groq's free plan, set `AI_COMMENTARY_MIN_INTERVAL_MS=12000`, or the daily quota is used up within minutes. [docs/ai.md](docs/ai.md) explains the models, the checks, the limits and what has been verified against Groq.

## AI innings summaries

When an innings ends, the match page shows a card with the batting side, the innings, its final score and three highlights written by an AI model, marked as such. The highlights come from the facts of that innings alone: the total, the leading run scorers and wicket takers, the highest partnership, the fall of wickets and the runs in each stretch of overs, all worked out by the application from the stored balls. The answer is checked against those facts before it is stored, and a highlight with a name, number or claim that the facts do not hold is thrown away.

![The AI summary of an innings of the demo match, above its scorecard](docs/screenshots/innings-summary-desktop.jpg)

- The last ball of the innings comes first. It is stored, scored and sent before the summary is even asked for; the card says "Writing three highlights from the scorecard…" until the summary arrives by itself, usually about a second later.
- If no summary can be written, the card says "No AI summary is available for this innings." Nothing is made up instead.
- On a phone, [the highlights are stacked](docs/screenshots/innings-summary-mobile.jpg).

On Groq's free plan, summaries share the daily quota of Ask the Match's model and leave it the last 20 requests: enough for about 6 to 7 hours of the demo match a day. [docs/ai.md](docs/ai.md#innings-summaries) explains the model, the checks and what happens when the quota is used up.

## Design preview

To see every page with content, run `npm run dev` and open <http://localhost:5173/preview>. Everything there is fictional and labelled as such. The preview is separate from the application and is not part of production builds.

## API

All paths start with `/api`. Request and response bodies are JSON.

| Endpoint                                      | Access    | Input                                             | Success                                                                               |
| --------------------------------------------- | --------- | ------------------------------------------------- | ------------------------------------------------------------------------------------- |
| `GET /health`                                 | Anyone    |                                                   | 200 `{ "status": "ok" }`                                                              |
| `POST /auth/signup`                           | Anyone    | `{ email, password, name }`                       | 201 `{ "token", "user" }`                                                             |
| `POST /auth/login`                            | Anyone    | `{ email, password }`                             | 200 `{ "token", "user" }`                                                             |
| `GET /auth/me`                                | Signed in |                                                   | 200, the current user                                                                 |
| `GET /admin/users`                            | Admin     | Query: `limit`, `offset`                          | 200 `{ "users", "total" }`                                                            |
| `GET /matches`                                | Anyone    |                                                   | 200 `{ "matches" }`, live ones first                                                  |
| `GET /matches/:id`                            | Anyone    |                                                   | 200, the match with its scorecards                                                    |
| `GET /matches/:id/balls`                      | Anyone    | Query: `since`                                    | 200 `{ "lastSequence", "balls" }`                                                     |
| `POST /matches/:id/simulate`                  | Admin     | `{ "action": "start" }` or `"stop"`               | 200 `{ "matchId", "running", "changed" }`                                             |
| `POST /matches/:id/predictions`               | Fan       | `{ "innings", "over", "bucket" }`                 | 201, the prediction                                                                   |
| `GET /matches/:id/predictions/me`             | Fan       | Query: `limit`, `offset`                          | 200 `{ "matchId", "total", "predictions", "standing" }`                               |
| `GET /matches/:id/leaderboard`                | Anyone    | Query: `limit`, `offset`                          | 200 `{ "matchId", "total", "entries" }`                                               |
| `POST /matches/:id/chat`                      | Fan       | `{ "text" }`; header `Idempotency-Key` (optional) | 201, the message                                                                      |
| `GET /matches/:id/chat`                       | Anyone    | Query: `limit`, `before` or `after`               | 200 `{ "matchId", "messages", "hasEarlier", "hasLater", "lastSequence" }`             |
| `GET /matches/:id/commentary`                 | Anyone    | Query: `since`, `limit`                           | 200 `{ "matchId", "entries", "hasMore", "lastSequence", "lastBall" }`                 |
| `POST /matches/:id/ask`                       | Signed in | `{ "question" }`                                  | 200 `{ "answer" }`                                                                    |
| `GET /matches/:id/innings/:inningsId/summary` | Anyone    |                                                   | 200, the [AI summary](#ai-innings-summaries-1) of the innings and whether it is ready |

Send the token as `Authorization: Bearer <token>`. Passwords have 8 to 128 characters. Errors have the form `{ statusCode, error, message }`. Those of the chat and of Ask the Match have a `code` instead of `error`, see [below](#fan-chat).

| Status | Meaning                                                                                                                                                               |
| ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 400    | Invalid input, including fields not listed above. `message` lists each problem                                                                                        |
| 401    | Wrong email or password, or a missing, invalid or expired token                                                                                                       |
| 403    | The account is disabled, or its role does not allow this                                                                                                              |
| 404    | There is no match with this ID, or no innings with that ID in the match                                                                                               |
| 409    | The email is already registered, the match is not a simulated one, the over cannot be predicted (any more), or an `Idempotency-Key` was used for another chat message |
| 413    | The request body is larger than 16 KB                                                                                                                                 |
| 422    | The chat message breaks the rules of the chat                                                                                                                         |
| 429    | Too many attempts. The `Retry-After` header gives the wait in seconds                                                                                                 |
| 503    | The chat message could not be checked, so it was not posted; or Ask the Match needed its model, which could not answer. Try again shortly                             |

### Following a match

Every ball has a `sequence`: a whole number that rises by one with each delivery of the match and is never used again. `since` returns every ball after that number, in ascending order. Without it, or with 0, the whole history is returned.

```sh
curl "http://localhost:4000/api/matches/demo/balls?since=345"
```

```json
{
  "sequence": 346,
  "round": 2,
  "innings": 1,
  "over": 17,
  "ball": 4,
  "striker": { "id": "57f7953a-2a9b-4879-b739-8c5b7531dbb1", "name": "Devan Kurichi" },
  "nonStriker": { "id": "e74b3366-6dd4-4a72-a422-100a13c4ab0a", "name": "Elias Varnham" },
  "bowler": { "id": "7494b34b-ecad-4055-af13-95d03d8dcad4", "name": "Tariq Belloway" },
  "runs": 1,
  "runsOffBat": 1,
  "extras": { "wides": 0, "noBalls": 0, "byes": 0, "legByes": 0 },
  "legal": true,
  "boundary": false,
  "wicket": null,
  "commentary": "Belloway to Kurichi. Driven to deep cover for one.",
  "bowledAt": "2026-12-21T06:22:39.191Z"
}
```

The response holds a list of these in `balls`, and the number of the newest ball in `lastSequence`. `over` counts from 0, and `ball` is the legal ball that the delivery was meant to be, so a wide has the same number as the ball that replaces it. `runs` is everything the delivery added to the total. The schemas in [packages/shared/src/matches.ts](packages/shared/src/matches.ts) describe every field.

### Live updates

`/ws` sends each ball as soon as it is stored. It lies next to `/api`, not below it, and takes the same `since`:

```sh
node -e 'new WebSocket("ws://localhost:4000/ws?matchId=demo&since=345").onmessage = (event) => console.log(event.data)'
```

```json
{ "type": "ball", "seq": 346, "matchId": "demo", "ball": { "sequence": 346, "...": "as above" } }
```

First come the balls that were missed, then each new one. Every ball after `since` arrives exactly once and in ascending order, also if balls are bowled while the missed ones are being sent. After a lost connection, connect again with the last `seq` you received. [ARCHITECTURE.md](ARCHITECTURE.md#live-updates) explains how this works and what it guarantees.

| Parameter         | Meaning                                                                                                                                                                                                                                                                                                                       |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `matchId`         | Required. One connection follows one match                                                                                                                                                                                                                                                                                    |
| `since`           | The last `seq` received, in digits. Without it, or with 0, the whole history is sent                                                                                                                                                                                                                                          |
| `include`         | Optional topics, separated by commas, such as `match,predictions,chat,commentary,summaries`. `match` adds messages of the form `{ "type": "match", "matchId", "match" }` with the scorecards, as `GET /matches/:id` has them. `predictions`, `chat`, `commentary` and `summaries` add the messages [below](#predictions-live) |
| `chatSince`       | With `chat`: the `sequence` of the last chat message received. Without it, only messages posted after connecting are sent; with 0, the whole chat                                                                                                                                                                             |
| `commentarySince` | With `commentary`: the `commentarySeq` of the last AI line received. Without it, only lines finished after connecting are sent; with 0, all of them                                                                                                                                                                           |
| `summarySince`    | With `summaries`: the `summarySeq` of the last innings summary received. Without it, only summaries finished after connecting are sent; with 0, all of them                                                                                                                                                                   |

The address accepts plain WebSocket clients and Socket.IO clients. For Socket.IO, set the path and allow WebSockets only. Each message is a `message` event:

```js
const socket = io('http://localhost:4000', {
  path: '/ws',
  transports: ['websocket'],
  query: { matchId: 'demo', since: '345' },
});
socket.on('message', (message) => console.log(message.seq));
```

Nobody has to log in. A client that sends a token must send a valid one: as an `Authorization` header, or with Socket.IO also as `auth: { token }`. Do not put a token in the address, where it would end up in logs.

A connection that cannot be accepted is refused with an error in the same form as above: 400 for a missing or malformed parameter, 401 for an invalid token or a disabled account, 404 for an unknown match, 503 while the server shuts down. Plain clients get it as the HTTP response, Socket.IO clients in `error.data` of the `connect_error` event. Whatever a client sends after that is ignored.

### Predictions

```sh
curl -X POST http://localhost:4000/api/matches/demo/predictions \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{ "innings": 1, "over": 5, "bucket": "0-5" }'
```

```json
{
  "id": "177f8193-4e3c-4dee-8209-191dd19f33fd",
  "matchId": "demo",
  "round": 5,
  "innings": 1,
  "over": 5,
  "bucket": "0-5",
  "status": "submitted",
  "actualRuns": null,
  "actualBucket": null,
  "points": null,
  "scoredAt": null,
  "createdAt": "2026-12-21T08:36:53.025Z"
}
```

| Field     | Meaning                                                                                                                                               |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `innings` | 1 or 2. The round is the one that the next ball belongs to: once a simulated match is over, that is the next game. `round` in the response says which |
| `over`    | **Counted from 0**, like `over` of a ball. Over 5 has the balls 5.1 to 5.6, and the interface calls it "over 6". 0 to 19 in a T20                     |
| `bucket`  | `"0-5"`, `"6-10"` or `"11+"`, with a plain hyphen. The same text is used in requests, responses, the database and the interface                       |

Nothing else can be sent: no points, no time and no user. `status` is `submitted` until the over starts, `locked` while it is bowled, and then `scored`, or `void` if the innings ended first.

| Refused with | When                                                                                                                                                                                 |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 400          | Another bucket, an innings or over that this match does not have, or a field that is not listed above                                                                                |
| 401, 403     | Nobody is logged in, or the account is not a fan's                                                                                                                                   |
| 409          | The over has started or is complete, the innings or the match is over, the second innings is asked for before the first ball of its game, or this user has predicted the over before |
| 429          | More than 60 attempts by one user in a minute                                                                                                                                        |

`GET /matches/:id/predictions/me` returns the user's own predictions, latest over first, 50 at a time unless `limit` says otherwise (at most 100). `standing` is the user's place on the leaderboard, or `null` before the first result.

`GET /matches/:id/leaderboard` returns the best 20 players, or as many as `limit` says (at most 100):

```json
{
  "matchId": "demo",
  "total": 2,
  "entries": [
    {
      "rank": 1,
      "user": { "id": "a8f7ca2b-962c-4642-aa73-3e0aaeb9c5ed", "name": "Asha Rao" },
      "totalPoints": 10,
      "correctPredictions": 1,
      "totalPredictions": 1
    }
  ]
}
```

Equal points share a rank, and the ranks after it are skipped: 1, 2, 2, 4. `totalPredictions` counts those that have been scored. The ID and the chosen name are all that is shown about a user.

### Predictions, live

With `include=predictions`, a live connection also reports what happens to predictions. Without it, a client gets nothing but balls.

| Message                | Sent to              | Content besides `type` and `matchId`                                                                                               |
| ---------------------- | -------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `prediction:submitted` | The user who made it | `prediction`                                                                                                                       |
| `prediction:locked`    | Everybody            | `round`, `innings`, `over`                                                                                                         |
| `prediction:scored`    | Everybody            | `round`, `innings`, `over`, `status` (`scored` or `void`), `actualRuns`, `actualBucket`, and the user's own `prediction` or `null` |
| `leaderboard:updated`  | Everybody            | `leaderboard`, as the endpoint returns its first page, and the user's own `standing` or `null`                                     |

The personal parts need a token. Each message is sent once for each connection. There is no replay for them: after connecting, read `predictions/me` and `leaderboard` once.

### Fan chat

```sh
curl -X POST http://localhost:4000/api/matches/demo/chat \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: 6f1c2a9e0b7d4e85" \
  -d '{ "text": "What a fantastic shot!" }'
```

```json
{
  "id": "0b8e6a52-61c4-4b7e-9a37-2f1d8c0e5a14",
  "sequence": 42,
  "matchId": "demo",
  "user": { "id": "a8f7ca2b-962c-4642-aa73-3e0aaeb9c5ed", "name": "Asha Rao" },
  "text": "What a fantastic shot!",
  "createdAt": "2026-12-22T09:14:05.318Z"
}
```

`text` is all that can be sent. The sender is the owner of the token, and the server sets `sequence` and `createdAt`. Spaces and line breaks in a row become one space, and the text is trimmed. It then has to have 1 to 280 characters and something visible, and no control characters.

`sequence` counts the approved messages of a match from 1, without gaps. It has nothing to do with the numbers of balls.

`Idempotency-Key` is optional: 8 to 64 letters, digits, `-` or `_`, new for each message. A request that is sent again with the same key, for example after a lost answer, gets the first answer and does not post the message twice.

| Refused with | `code`                   | When                                                                                                                                |
| ------------ | ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------- |
| 400          |                          | The text is empty, only spaces, longer than 280 characters, or has control characters; any other field; a malformed key or match ID |
| 401, 403     |                          | Nobody is logged in, the account is disabled, or the account is an administrator's                                                  |
| 404          |                          | There is no match with this ID                                                                                                      |
| 409          | `IDEMPOTENCY_KEY_REUSED` | The key was used before, for another text or match                                                                                  |
| 413          |                          | The body is larger than 16 KB                                                                                                       |
| 422          | `MESSAGE_REJECTED`       | The moderator found that the message breaks the rules. It is not shown to anybody                                                   |
| 429          | `RATE_LIMITED`           | The user has sent 5 messages in the last 10 seconds. `Retry-After` says when the next one may be sent                               |
| 503          | `MODERATION_UNAVAILABLE` | The moderator could not be asked, or did not answer in time. Nothing was posted                                                     |

```json
{ "statusCode": 422, "code": "MESSAGE_REJECTED", "message": "This message cannot be sent." }
```

`GET /matches/:id/chat` needs no login and returns approved messages only, oldest first:

| Query    | Returns                                              |
| -------- | ---------------------------------------------------- |
| None     | The latest 50 messages                               |
| `before` | The 50 messages before this `sequence`, to page back |
| `after`  | The 50 messages after this `sequence`, to catch up   |
| `limit`  | Instead of 50, from 1 to 100                         |

`hasEarlier` and `hasLater` say whether there is more in either direction. `lastSequence` is the number of the newest message of the match, 0 without any.

### Fan chat, live

With `include=chat`, a live connection also brings the approved chat messages of the match. Blocked messages are never sent.

```json
{ "type": "chat:message", "matchId": "demo", "message": { "sequence": 42, "...": "as above" } }
```

Chat messages are numbered on their own, and `chatSince` is their cursor, separate from `since`. First come the messages after `chatSince`, then each new one. Each arrives exactly once and in the order of `sequence`, also while messages are being posted during the replay. After a lost connection, connect again with the last `message.sequence` received. A `chatSince` beyond the newest message counts as the newest.

To show a chat, read `GET /matches/:id/chat` once, then connect with `chatSince` set to its `lastSequence`. Nothing is lost in between.

### AI commentary

`GET /matches/:id/commentary` needs no login and returns the AI line of each ball after `since`, in ball order:

```json
{
  "matchId": "demo",
  "entries": [
    {
      "ballSeq": 346,
      "innings": 2,
      "status": "ready",
      "text": "Velluri drives Savarin through extra cover for four, and the score moves to 12/0.",
      "commentarySeq": 120,
      "generatedAt": "2026-12-22T08:43:51.204Z"
    },
    {
      "ballSeq": 347,
      "innings": 2,
      "status": "pending",
      "text": null,
      "commentarySeq": null,
      "generatedAt": null
    }
  ],
  "hasMore": false,
  "lastSequence": 120,
  "lastBall": 347
}
```

| Field           | Meaning                                                                                                                                |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `status`        | `pending` while the line is written, `ready` with `text`, or `unavailable`: no line could be written, and none will be                 |
| `commentarySeq` | Counts the finished lines of the match, ready or unavailable, without gaps, in the order they were finished. **Not** the ball's number |
| `lastSequence`  | The newest `commentarySeq`. Connect with `commentarySince` set to it, and no line is lost in between                                   |
| `lastBall`      | The newest ball. A ball up to it without an entry has no line and never will: it was bowled before AI commentary began                 |

`since` is a ball `sequence`, 0 for the first ball, and `limit` takes 1 to 300 (the default). `hasMore` says whether more entries follow.

With `include=commentary`, a live connection brings each line once it has been stored:

```json
{
  "type": "commentary",
  "matchId": "demo",
  "ballSeq": 346,
  "commentarySeq": 120,
  "text": "Velluri drives Savarin through extra cover for four, and the score moves to 12/0."
}
```

```json
{ "type": "commentary:unavailable", "matchId": "demo", "ballSeq": 347, "commentarySeq": 121 }
```

A line never arrives before its ball on the same connection, and each arrives once. After a lost connection, connect again with the last `commentarySeq` received as `commentarySince`. Ball messages are exactly as before, with or without `commentary`.

### Ask the Match

```sh
curl -X POST http://localhost:4000/api/matches/demo/ask \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{ "question": "Who is the top scorer?" }'
```

```json
{ "answer": "Ishaan Velluri (Coromandel Comets) is the top scorer with 12 runs off 6 balls." }
```

The body has `question` and nothing else, 1 to 300 characters on one line. The answer is `{ "answer" }` and nothing else, at most 600 characters. When the data does not hold the answer, it is "I can't verify that from the available match data.", with a reason where there is one.

| Refused with | `code`                  | When                                                                                                                            |
| ------------ | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| 400          |                         | The question is empty, only spaces, longer than 300 characters or has control characters; any other field; a malformed match ID |
| 401, 403     |                         | Nobody is logged in, or the account is disabled                                                                                 |
| 404          |                         | There is no match with this ID                                                                                                  |
| 429          | `RATE_LIMITED`          | The user has asked 10 questions in the last 60 seconds. `Retry-After` gives the wait                                            |
| 503          | `ASSISTANT_UNAVAILABLE` | The question needed the AI model, which could not be asked or did not answer in time                                            |

### AI innings summaries

Every innings of a match has an `id`, in `innings` and `scorecards` of `GET /matches/:id`. `GET /matches/:id/innings/:inningsId/summary` needs no login and says where its AI summary stands:

```json
{
  "matchId": "demo",
  "inningsId": "6d62aa33-b7e5-4b7f-a91e-40f5c970c628",
  "innings": 1,
  "round": 3,
  "battingTeam": {
    "id": "376d8107-9700-42fa-815c-538353903410",
    "name": "Coromandel Comets",
    "code": "CMC"
  },
  "score": { "runs": 194, "wickets": 6, "legalBalls": 120, "overs": "20.0" },
  "status": "ready",
  "highlights": [
    {
      "title": "Coromandel Comets finish 194/6",
      "description": "Coromandel Comets posted 194 runs for 6 wickets in 20.0 overs with a run rate of 9.7."
    },
    {
      "title": "Ruan Thessel unbeaten 34",
      "description": "Ruan Thessel remained not out on 34 runs from 11 balls, hitting 2 fours and 4 sixes."
    },
    {
      "title": "68-run fourth‑wicket partnership",
      "description": "Nikhil Sorabjee and Marcus Oduya added 68 runs for the fourth wicket in 50 balls."
    }
  ],
  "summarySeq": 3,
  "generatedAt": "2026-12-23T03:46:19.492Z"
}
```

| `status`      | Meaning                                                                                              |
| ------------- | ---------------------------------------------------------------------------------------------------- |
| `in_progress` | The innings is still being played. There is no summary yet                                           |
| `pending`     | The innings is over, and its summary is being written                                                |
| `ready`       | `highlights` holds exactly three, each with a `title` and a `description`, and `generatedAt` is set  |
| `unavailable` | No summary could be written, and none will be. `highlights` is null; nothing is made up in its place |

`score` is the final score of an innings that is over, or the score so far. `summarySeq` counts the finished summaries of the match, ready or unavailable, without gaps, in the order they were finished; it is null until then. The answer is 404 for an unknown match or an innings of another match, and 400 for an innings ID that is not a UUID.

With `include=summaries`, a live connection brings each summary once it has been stored:

```json
{
  "type": "innings:summary",
  "matchId": "demo",
  "inningsId": "6d62aa33-b7e5-4b7f-a91e-40f5c970c628",
  "highlights": [{ "title": "...", "description": "..." }, { "...": "..." }, { "...": "..." }],
  "summarySeq": 3
}
```

```json
{ "type": "innings:summary:unavailable", "matchId": "demo", "inningsId": "...", "summarySeq": 4 }
```

A summary never arrives before the ball that ended its innings on the same connection, and each arrives once. After a lost connection, connect again with the last `summarySeq` received as `summarySince`. Other messages are exactly as before, with or without `summaries`.

### Starting and stopping the simulator

```sh
curl -X POST http://localhost:4000/api/matches/demo/simulate \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{ "action": "start" }'
# {"matchId":"demo","running":true,"changed":true}
```

A request without a body starts the simulator. Repeating a request is safe: `changed` is `false` if there was nothing to do. A match never has more than one simulator.

### Creating an administrator

Every signup creates a fan. There is no default administrator account. Sign up normally, then promote the account from a machine that can reach the database:

```sh
npm run user:set-role -- you@example.com admin
```

The change applies at once, without a new login. Use `fan` instead of `admin` to undo it.

## Running several API processes

One API process is enough for development, and needs no Redis. Several processes can serve one match together: they share PostgreSQL, and with Redis each one hears of every change from the others at once. Without Redis they find out from PostgreSQL within half a second. How this works, and what happens when Redis fails, is in [ARCHITECTURE.md](ARCHITECTURE.md#several-server-processes).

1. Start Redis 7 or later with a password, reachable only from the API servers. Any of these will do on Windows:
   - Docker Desktop: `docker run -d --name krikbuzz-redis -p 127.0.0.1:6379:6379 redis:8 redis-server --requirepass <password>`
   - WSL: `sudo apt install redis-server`, then set `requirepass` in `/etc/redis/redis.conf`.
   - Without Docker or WSL: a Windows build of the Redis source, such as those of the [redis-windows](https://github.com/redis-windows/redis-windows/releases) project (a community build, not one from Redis Ltd.). Compare the archive's SHA-256 with the one on its release page (`Get-FileHash redis.zip`), unpack it, and run `redis-server.exe --bind 127.0.0.1 --port 6379 --requirepass <password>`. [Memurai](https://www.memurai.com/) is a commercial alternative.
2. Add `REDIS_URL=redis://default:<password>@localhost:6379` to `backend/.env`. Every process must have the same `DATABASE_URL`, `JWT_SECRET` and `REDIS_URL`. Processes started from the same `backend/.env` have that already.
3. Build once with `npm run build`, then start each process in its own terminal with its own port:

```powershell
# PowerShell, from backend/
$env:PORT = '4001'; node dist/main.js
$env:PORT = '4002'; node dist/main.js
```

```bash
# bash, from backend/
PORT=4001 node dist/main.js
PORT=4002 node dist/main.js
```

4. Put a reverse proxy in front that sends `/api` and `/ws` to any of them (see [Behind a reverse proxy](ARCHITECTURE.md#behind-a-reverse-proxy)).

Each process logs once if it cannot reach Redis, and `Works again` when it can. It never logs the address or password. `npm run test:multi-instance` runs two such processes against a Redis server of its own; see [docs/testing.md](docs/testing.md#several-server-processes).

## Commands

Run these from the repository root.

| Command                       | What it does                                                                                                                   |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `npm run dev`                 | Runs the API (port 4000) and web client (port 5173)                                                                            |
| `npm run dev:backend`         | Runs only the API                                                                                                              |
| `npm run dev:frontend`        | Runs only the web client                                                                                                       |
| `npm run build`               | Builds all workspaces for production                                                                                           |
| `npm run typecheck`           | Type-checks source and tests                                                                                                   |
| `npm run lint`                | Runs ESLint, with warnings treated as errors                                                                                   |
| `npm run format`              | Formats every file with Prettier (`format:check` to verify)                                                                    |
| `npm test`                    | Unit, component and HTTP tests; needs no database                                                                              |
| `npm run test:integration`    | Backend tests on PostgreSQL; needs `TEST_DATABASE_URL`                                                                         |
| `npm run test:e2e`            | Playwright tests on the production builds, then the innings summary test with a fast simulator; needs `TEST_DATABASE_URL`      |
| `npm run test:redis`          | Several servers with a real Redis server, including its failure; needs `REDIS_SERVER` and `TEST_DATABASE_URL`                  |
| `npm run test:multi-instance` | Two API processes, real Redis and 52 clients through failures; see [docs/testing.md](docs/testing.md#several-server-processes) |
| `npm run test:load`           | Follows a running match with 50 clients; see [docs/testing.md](docs/testing.md#load-test)                                      |
| `npm run test:load:chat`      | 50 clients follow the chat while 10 fans post; see [docs/testing.md](docs/testing.md#chat-under-load)                          |
| `npm run moderation:verify`   | Asks the real Groq model about seven sample messages; needs `GROQ_API_KEY`                                                     |
| `npm run test:load:ai`        | Follows a running match and its AI commentary with 50 clients; see [docs/testing.md](docs/testing.md#ai-under-load)            |
| `npm run ai:verify`           | Asks the real Groq models for sample commentary, answers and an innings summary; needs `GROQ_API_KEY`                          |
| `npm run migration:run`       | Applies pending migrations                                                                                                     |
| `npm run migration:revert`    | Reverts the latest migration                                                                                                   |
| `npm run migration:show`      | Lists migrations and whether each is applied                                                                                   |
| `npm run user:set-role`       | Makes an existing user a `fan` or an `admin`                                                                                   |

## Environment variables

Invalid values stop the application with a message that names each variable at fault.

### Backend: `backend/.env`

| Variable                        | Required        | Default                        | Purpose                                                                                                                                                                                                                                                                                       |
| ------------------------------- | --------------- | ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`                  | Yes             |                                | PostgreSQL connection string                                                                                                                                                                                                                                                                  |
| `JWT_SECRET`                    | Yes             |                                | Signs access tokens; at least 32 characters                                                                                                                                                                                                                                                   |
| `JWT_TTL_SECONDS`               | No              | `28800`                        | How long a login lasts                                                                                                                                                                                                                                                                        |
| `TRUST_PROXY_HOPS`              | No              | `0`                            | Number of reverse proxies in front of the API                                                                                                                                                                                                                                                 |
| `DATABASE_SSL`                  | No              | `false`                        | `true` to use TLS with certificate verification                                                                                                                                                                                                                                               |
| `PORT`                          | No              | `4000`                         | API port                                                                                                                                                                                                                                                                                      |
| `SIMULATOR_INTERVAL_MS`         | No              | `2500`                         | Time between two balls of the demo match, from 20 to 2800                                                                                                                                                                                                                                     |
| `REDIS_URL`                     | No              |                                | Lets several server processes tell each other at once about every change: balls, predictions, chat and AI text. Not needed for one. See [Running several API processes](#running-several-api-processes)                                                                                       |
| `CORS_ORIGINS`                  | No              | `http://localhost:5173`        | Comma-separated browser origins allowed to call the API                                                                                                                                                                                                                                       |
| `NODE_ENV`                      | No              | `development`                  | `development`, `test` or `production`                                                                                                                                                                                                                                                         |
| `TEST_DATABASE_URL`             | No              |                                | Database for integration and end-to-end tests; must end in `_test`                                                                                                                                                                                                                            |
| `GROQ_API_KEY`                  | For chat and AI |                                | The key for Groq, which checks chat messages, writes AI commentary and innings summaries, and explains answers. Without it, every chat message is refused with 503, every AI line and innings summary is unavailable, and Ask the Match answers only what the application can work out itself |
| `GROQ_MODERATION_MODEL`         | No              | `openai/gpt-oss-safeguard-20b` | The Groq model that checks messages. See [docs/chat.md](docs/chat.md#the-model)                                                                                                                                                                                                               |
| `GROQ_MODERATION_TIMEOUT_MS`    | No              | `4000`                         | How long one question to Groq may take, from 500 to 30000. There is one retry                                                                                                                                                                                                                 |
| `GROQ_COMMENTARY_MODEL`         | No              | `openai/gpt-oss-20b`           | The Groq model that writes AI commentary. See [docs/ai.md](docs/ai.md#the-provider-and-the-models)                                                                                                                                                                                            |
| `GROQ_COMMENTARY_TIMEOUT_MS`    | No              | `10000`                        | How long one request for commentary may take, from 500 to 60000                                                                                                                                                                                                                               |
| `GROQ_ASK_MODEL`                | No              | `openai/gpt-oss-120b`          | The Groq model that explains answers in Ask the Match                                                                                                                                                                                                                                         |
| `GROQ_ASK_TIMEOUT_MS`           | No              | `8000`                         | How long one request for an answer may take, from 500 to 30000                                                                                                                                                                                                                                |
| `AI_COMMENTARY`                 | No              | `on`                           | `off` writes no AI commentary; balls are bowled and sent as before                                                                                                                                                                                                                            |
| `AI_COMMENTARY_MIN_INTERVAL_MS` | No              | `0`                            | The shortest time between two commentary requests; the balls in between are written together. `12000` suits Groq's free plan                                                                                                                                                                  |
| `GROQ_SUMMARY_MODEL`            | No              | `openai/gpt-oss-120b`          | The Groq model that writes innings summaries. See [docs/ai.md](docs/ai.md#the-provider-and-the-models)                                                                                                                                                                                        |
| `GROQ_SUMMARY_TIMEOUT_MS`       | No              | `20000`                        | How long one request for a summary may take, from 500 to 60000                                                                                                                                                                                                                                |
| `AI_SUMMARIES`                  | No              | `on`                           | `off` writes no innings summaries; every innings is marked unavailable, and balls are bowled and sent as before                                                                                                                                                                               |
| `AI_SUMMARY_RESERVED_REQUESTS`  | No              | `20`                           | Summaries wait while this many requests of the day, or fewer, are left on their model, so that Ask the Match keeps them                                                                                                                                                                       |

### Frontend: `frontend/.env` (optional)

| Variable            | Default                 | Purpose                                                                |
| ------------------- | ----------------------- | ---------------------------------------------------------------------- |
| `VITE_API_BASE_URL` | `/api`                  | Where the browser sends API requests. Public: compiled into the bundle |
| `API_PROXY_TARGET`  | `http://localhost:4000` | Where the Vite dev and preview servers forward `/api` and `/ws`        |

## Repository layout

```text
frontend/          React web client, with Playwright tests in e2e/
backend/           NestJS API
  src/scoring/     Cricket scoring rules, without any framework
  src/matches/     Match data and the match API
  src/simulator/   The simulator of the demo match
  src/predictions/ Predictions, their results and the leaderboard
  src/chat/        The fan chat: messages, the rate limit and the chat API
  src/moderation/  Checking chat messages, and the adapter for Groq
  src/ai/          The language model interface, its Groq adapter, and checks against the data
  src/commentary/  AI commentary: the jobs, the worker, the checks and the commentary API
  src/summaries/   AI innings summaries: the facts, the jobs, the worker, the checks and the summary API
  src/ask/         Ask the Match: the match context, answers from code, and the answer check
  src/live/        Live updates over WebSockets
  src/database/    Connection and migrations
packages/shared/   API contracts used by both
docker/            PostgreSQL for local development
docs/              Design system, database, data model, chat, AI and testing guides
```

See [ARCHITECTURE.md](ARCHITECTURE.md) for how the pieces fit together and why, including the [scoring rules](ARCHITECTURE.md#scoring), the [rules for predictions](ARCHITECTURE.md#predictions) and the [design of the chat](ARCHITECTURE.md#fan-chat), [docs/chat.md](docs/chat.md) for setting up chat moderation, [docs/ai.md](docs/ai.md) for AI commentary, innings summaries and Ask the Match, [docs/design-system.md](docs/design-system.md) for the interface, [docs/data-model.md](docs/data-model.md) for the database design, and [docs/testing.md](docs/testing.md) for the test suites.
