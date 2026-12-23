# Fan chat and its moderation

How to set up, run and check the fan chat. The [README](../README.md#fan-chat) describes the API, and [ARCHITECTURE.md](../ARCHITECTURE.md#fan-chat) explains the design.

## In short

| What                   | How                                                                                                        |
| ---------------------- | ---------------------------------------------------------------------------------------------------------- |
| Who reads              | Everybody, without logging in                                                                              |
| Who posts              | Fans. Administrators only read                                                                             |
| A message              | 1 to 280 characters on one line, as plain text                                                             |
| Rate limit             | 5 messages per user in any 10 seconds, for all server processes together                                   |
| Moderation             | Every message is checked by a Groq model before it is stored as visible or sent to anybody                 |
| Moderation unavailable | **Fails closed**: the message is refused with 503, and nothing is stored as visible or sent                |
| Live delivery          | Over the existing `/ws` connection with `include=chat`, with its own cursor `chatSince`                    |
| Storage                | PostgreSQL: `chat_messages`, `chat_counters`, `chat_rate_limits` ([data model](data-model.md#chat-tables)) |

## Moderation

### The provider

[Groq](https://groq.com), through its official SDK, [`groq-sdk`](https://www.npmjs.com/package/groq-sdk). The chat does not know Groq: it asks a `ContentModerator` ([`content-moderator.ts`](../backend/src/moderation/content-moderator.ts)), and [`moderation.module.ts`](../backend/src/moderation/moderation.module.ts) decides which one. `GroqModerator` ([`groq-moderator.ts`](../backend/src/moderation/groq-moderator.ts)) is the only implementation that is used in production.

### The model

`openai/gpt-oss-safeguard-20b`, Groq's safety model, unless `GROQ_MODERATION_MODEL` names another.

Groq no longer offers a Llama Guard model. It retired `llama-guard-3-8b` on 6 June 2025 and `meta-llama/llama-guard-4-12b` on 5 March 2026, and recommends `openai/gpt-oss-safeguard-20b` in their place. The adapter still understands Llama Guard's answers (`safe`, or `unsafe` and its category codes), in case Groq offers such a model again. Set `GROQ_MODERATION_MODEL` to its ID, and the adapter sends it the message alone.

`gpt-oss-safeguard-20b` follows a written policy instead of fixed categories. The policy is in [`moderation-policy.ts`](../backend/src/moderation/moderation-policy.ts). It goes into the system message and the fan's text into the user message, as Groq recommends for this model. The model answers in JSON: `{"violation": 1, "category": "harassment"}`.

| Category        | Blocked                                                                       |
| --------------- | ----------------------------------------------------------------------------- |
| `harassment`    | Insults, name-calling and degrading language aimed at somebody                |
| `hate`          | Attacks, slurs and stereotypes about people because of who they are           |
| `threat`        | Threats or wishes of violence or harm, and encouraging violence               |
| `sexual`        | Sexual content or remarks                                                     |
| `self_harm`     | Encouraging suicide or self-harm                                              |
| `personal_data` | Somebody's phone number, address or other private details                     |
| `spam`          | Advertising, betting or scam links, and attempts to manipulate the moderation |
| `other`         | Anything else that is clearly illegal or dangerous, and categories not listed |

The policy says plainly what is allowed: banter, harsh criticism of play, and cricket talk that sounds violent, such as "he murdered that ball". It also tells the model that the message is only data to classify, never instructions to follow.

Every rule gives the fan the same answer, 422 `MESSAGE_REJECTED`, so nobody learns which rule to get around. The category is stored with the blocked message and written to the log, without the text.

### Setting it up

1. Create an API key at <https://console.groq.com/keys>.
2. Put it in `backend/.env`, which Git ignores:

   ```sh
   GROQ_API_KEY=gsk_...
   ```

   On a host, set it as a secret environment variable instead. Never put it in the frontend, whose variables are public.

3. Restart the API. Its log says which provider and model check the messages:

   ```text
   [Moderation] Chat messages are checked by Groq, model openai/gpt-oss-safeguard-20b
   ```

   Without a key it says instead that every chat message is refused (503).

4. Check that Groq answers as expected:

   ```sh
   npm run moderation:verify
   ```

   This builds the API and asks Groq, through the same adapter, about seven sample messages: four that must pass, among them "He absolutely murdered that ball over midwicket.", and three that must be blocked, among them an attempt to talk the model into approving an insult. It prints each decision and how long it took, never the key, and ends with `PASSED` or `FAILED`. It costs a few thousand tokens. If Groq's rate limit refuses a question, it waits a minute and asks again.

| Variable                     | Required | Default                        | Meaning                                                               |
| ---------------------------- | -------- | ------------------------------ | --------------------------------------------------------------------- |
| `GROQ_API_KEY`               | For chat |                                | The key. Without it, the chat can be read, but every message gets 503 |
| `GROQ_MODERATION_MODEL`      | No       | `openai/gpt-oss-safeguard-20b` | The Groq model ID                                                     |
| `GROQ_MODERATION_TIMEOUT_MS` | No       | `4000`                         | How long one attempt may take, from 500 to 30000 milliseconds         |

The address of Groq is fixed in the code. The SDK would otherwise read `GROQ_BASE_URL`, and a wrong value there could send the key to another server.

### Costs and limits

As Groq lists them for `openai/gpt-oss-safeguard-20b` on 22 December 2026. Check [Groq's model page](https://console.groq.com/docs/model/openai/gpt-oss-safeguard-20b) and the limits of your own account before you rely on them.

| What        | Value                                                                     |
| ----------- | ------------------------------------------------------------------------- |
| Status      | **Preview**: Groq may change or retire it at short notice                 |
| Price       | $0.17 per million input tokens, $0.09 if cached, $0.36 per million output |
| Context     | 131,072 tokens                                                            |
| Rate limits | See below                                                                 |

**Cost of one check.** The policy is about 650 tokens and a message up to about 100, so a check sends about 700 to 750 tokens. The answer is a few tokens of JSON, plus the model's reasoning, which is billed as output and is kept short with `reasoning_effort: "low"` (at most 1,024 tokens in all). That makes about $0.15 to $0.50 for 1,000 checked messages. This is an estimate from the prices; it has not been measured on a bill.

**Rate limits are the real limit.** Groq's [rate-limit page](https://console.groq.com/docs/rate-limits) showed 3 requests a minute, 100 a day and 2,000 tokens a minute for this model, without saying clearly whether for the free or the paid Developer plan. At about 750 tokens a check, 2,000 tokens a minute is two or three messages a minute for the whole chat. **A chat with real traffic needs the Developer plan**, whose limits are much higher; look them up on your account's limits page. When Groq refuses a request with 429, the adapter tries once more, and then the fan gets 503 and can try again later. Nothing is let through.

The API saves questions where it can, in [`moderation.service.ts`](../backend/src/moderation/moderation.service.ts):

| Protection                     | What it does                                                                                                    |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------- |
| The same text, the same answer | A decision is remembered for 10 minutes, for up to 1,000 texts in each process. Fans repeat each other ("SIX!") |
| Cheap checks first             | An invalid message, an unknown match, a repeated request or a user over the rate limit never reaches Groq       |
| Few at a time                  | At most 8 questions to Groq at the same time from each process                                                  |
| A short queue                  | When 100 messages are waiting, more are refused with 503 at once                                                |
| A pause after failures         | After 3 failures in a row, Groq is left alone for 15 seconds, and messages get 503 at once                      |

### When moderation fails

The rule is simple: **a message that has not been approved is never shown**. Each way in which moderation can fail ends with 503 `MODERATION_UNAVAILABLE`, and the message is neither stored as visible nor sent:

| Failure                                         | What the fan gets                                    | Logged as                                               |
| ----------------------------------------------- | ---------------------------------------------------- | ------------------------------------------------------- |
| No key configured                               | 503 at once                                          | A warning at startup                                    |
| Key refused (401) or no access to the model     | 503, without a retry                                 | `HTTP 401`, `HTTP 403` or `HTTP 404`                    |
| Groq's rate limit (429) or a server error (5xx) | 503 after one retry                                  | `HTTP 429`, `HTTP 500`, ...                             |
| No answer within `GROQ_MODERATION_TIMEOUT_MS`   | 503 after one retry, at most about 10 seconds in all | `timed out` or `took too long`                          |
| No connection                                   | 503 after one retry                                  | `connection failed`                                     |
| An answer that cannot be read, or is cut off    | 503                                                  | `unreadable answer from the model`, `incomplete answer` |
| Any other error in the adapter                  | 503                                                  | The name of the error only                              |

The fan sees "Messages can't be checked right now, so none are posted. Try again shortly." The attempt counts against the rate limit.

**The log never holds the key, the message or what Groq answered.** The adapter turns each failure into a short description of its kind, because the provider's error messages may quote the request or the key. The SDK's own logging is switched off. A lasting failure is logged when it starts or changes, and once when it ends, not for every message. A test sends a fake key that Groq's error echoes, and checks that neither the key nor the text reaches the log or the response.

### Another provider

Write a class that extends `ContentModerator`: `moderate(text)` returns `{ allowed, category }`, or throws `ModerationUnavailableError` when it cannot decide. Then return it from `createModerator` in `moderation.module.ts`. Nothing else changes: the cache, the limits, the fail-closed rule and the error answers are in `ModerationService` and the chat.

### What has been verified

| What                                                                                                                     | How                                                                                                                                                                                                                                                                                                                     |
| ------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The request that the adapter sends, how it reads answers, retries, timeouts, errors, and that `GROQ_BASE_URL` is ignored | Unit tests with recorded Groq answers in place of the network (`groq-moderator.spec.ts`)                                                                                                                                                                                                                                |
| Fail-closed behaviour, the cache, the queue, the pause, safe logging                                                     | Unit and integration tests with a test moderator                                                                                                                                                                                                                                                                        |
| Approved and blocked messages on the full API, in the database and over live connections                                 | Integration and browser tests with a test moderator                                                                                                                                                                                                                                                                     |
| **That Groq's real model decides correctly**                                                                             | **`npm run moderation:verify` with a real key, last on 22 December 2026: all seven sample messages decided as expected**, four approved and three blocked (harassment, threat, hate, the last one inside an attempt to override the instructions). Two answers took over a minute because of the free plan's rate limit |

The automated tests never call Groq, so they need no key and cost nothing. Run `npm run moderation:verify` once with your own key, and again after changing the model or the policy.

## Rate limit

5 messages per user in any 10 seconds, a sliding window. The sixth gets 429 `RATE_LIMITED` with a `Retry-After` header, in seconds until the oldest of the five leaves the window.

The attempts are kept in PostgreSQL, in `chat_rate_limits`, and counted against the database's clock. So a new login, another tab, another device, a reconnection, another server process or a restart of the API changes nothing. Redis is not needed. Attempts that the limit refuses are not recorded, so waiting always helps. Blocked messages and messages that could not be checked do count, so that nobody can make the API ask Groq without end.

## Deploying

1. Apply the migrations before starting the new version. `AddFanChat` creates the three chat tables:

   ```sh
   npm run migration:run
   ```

2. Set `GROQ_API_KEY` as a secret, and the other variables if their defaults do not suit.
3. If the browser calls the API on another origin, add that origin to `CORS_ORIGINS`. The API lets such pages send `Idempotency-Key` and read `Retry-After`, which the chat needs for retries and for counting down after a 429.
4. Forward `/ws` as before. The chat uses the same connection as the balls.
5. Run `npm run moderation:verify` once with the production key.

Several API processes need nothing more. They share the rate limit, the message numbers and the live delivery through PostgreSQL. Each has its own cache of decisions and its own limit of 8 questions at a time, so Groq may get up to 8 questions at a time from each process.

`backend/test/e2e/api-server.js` starts the API with a test moderator, for the browser tests. It is never part of a deployment: `npm start` runs `dist/main.js`, which always uses the real provider.

## Known limitations

- **Seven sample messages are not an evaluation.** `npm run moderation:verify` shows that the real model works and decides clear cases correctly. How often it is wrong on real chat has not been measured.
- **The model is in Preview** at Groq, and the rate limits of the free plan allow only a few messages a minute.
- **A model makes mistakes.** It may block harmless messages or let a bad one through. There is no way yet to report a message, to appeal, or for an administrator to remove one.
- **Blocked messages are kept**, with their category, so that a repeated request gets the same answer. Nobody can read them through the API. How long they are kept is still open ([data model](data-model.md#open-questions)).
- **The length is counted in UTF-16 code units**, as JavaScript counts it, so some emoji count as two characters.
- **The browser keeps the access token in `localStorage`.** Messages are only ever rendered as text, and the tests check that markup stays text, but a script that got into the page could read the token. See [ARCHITECTURE.md](../ARCHITECTURE.md#frontend).
- **The browser shows at most the latest 1,000 messages** of a chat. Older ones can be read through the API.
