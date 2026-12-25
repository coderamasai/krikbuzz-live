# AI commentary, innings summaries and Ask the Match

How the three AI features work, how to set them up, and what has been checked against the real provider. The [README](../README.md#ai-commentary) describes the API, and [ARCHITECTURE.md](../ARCHITECTURE.md#ai-commentary) the design.

## In short

| What                       | AI commentary                                                                      | Innings summaries                                                                                                                                                          | Ask the Match                                                                                        |
| -------------------------- | ---------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| What it does               | One short line for every stored ball, under the scorer's own description           | Three highlights of each innings, once it has ended                                                                                                                        | Answers a fan's question about one match                                                             |
| Where the facts come from  | The stored ball and the score after it, worked out by the scoring engine           | `InningsSummaryContextService`: the innings' stored balls, scored again by the scoring engine; every total, leader, partnership and stretch of overs is worked out in code | A context built from PostgreSQL by `MatchContextService`; every number is worked out in code         |
| Model                      | `openai/gpt-oss-20b` on Groq (`GROQ_COMMENTARY_MODEL`)                             | `openai/gpt-oss-120b` on Groq (`GROQ_SUMMARY_MODEL`)                                                                                                                       | `openai/gpt-oss-120b` on Groq (`GROQ_ASK_MODEL`), only for questions that code cannot answer exactly |
| When the model fails       | The line becomes `unavailable`. Nothing is made up instead                         | Tried again, 3 attempts at most; then the innings has no summary (`unavailable`). Nothing is made up instead                                                               | 503 `ASSISTANT_UNAVAILABLE`, or "I can't verify that from the available match data."                 |
| Effect on balls and scores | None. The ball is stored, scored and sent before the line is even asked for        | None. The job is stored with the ball that ends the innings, and the model is asked after that ball has been sent                                                          | None. Questions run in the request of the fan who asks                                               |
| Who may use it             | Everybody reads it                                                                 | Everybody reads it                                                                                                                                                         | Any signed-in user: 10 questions in any 60 seconds                                                   |
| Storage                    | `ball_commentaries`, `commentary_counters` ([data model](data-model.md#ai-tables)) | `innings_summaries`, `summary_counters` ([data model](data-model.md#innings_summaries))                                                                                    | `ask_rate_limits` only. Questions and answers are not stored                                         |

**The model explains; it is never the source of a fact.** All three features hand the model verified data, check every word of its answer against that data, and throw away anything that does not match.

## The provider and the models

[Groq](https://groq.com), through its official SDK [`groq-sdk`](https://www.npmjs.com/package/groq-sdk), with the same `GROQ_API_KEY` as the [chat moderation](chat.md). The features do not know Groq: they ask a `LanguageModel` ([`language-model.ts`](../backend/src/ai/language-model.ts)), and `GroqLanguageModel` ([`groq-language-model.ts`](../backend/src/ai/groq-language-model.ts)) is the only implementation used in production.

| Setting   | Commentary                                      | Innings summaries                                                           | Ask the Match                             |
| --------- | ----------------------------------------------- | --------------------------------------------------------------------------- | ----------------------------------------- |
| Model     | `openai/gpt-oss-20b`                            | `openai/gpt-oss-120b`                                                       | `openai/gpt-oss-120b`                     |
| Why       | Fast and cheap; one sentence needs little       | Reads the facts of a whole innings; a production model on Groq              | Better at reading a whole scorecard       |
| Answer    | JSON with a strict schema: `{ "lines": [...] }` | JSON with a strict schema: `{ "highlights": [{ "title", "description" }] }` | JSON with a strict schema: `{ "answer" }` |
| Reasoning | `reasoning_effort: "low"`                       | `reasoning_effort: "low"`                                                   | `reasoning_effort: "low"`                 |
| Timeout   | `GROQ_COMMENTARY_TIMEOUT_MS`, 10 s              | `GROQ_SUMMARY_TIMEOUT_MS`, 20 s                                             | `GROQ_ASK_TIMEOUT_MS`, 8 s                |
| Retries   | From the database, later (see below)            | From the database, later (see [below](#retries-1))                          | One, only if the answer was rejected      |

The commentary and Ask models were chosen from those that Groq listed for the key on 22 December 2026 and that accept `response_format` with `strict: true`, which keeps the answers in a shape the code can read. The SDK's own retries are off: every retry costs quota, so the caller decides.

The summary model was chosen on 23 December 2026 in the same way. Two of the listed models accepted the exact request of the summaries, strict schema included: `openai/gpt-oss-120b` and `qwen/qwen3.8-27b`. Groq lists the first as a production model and the second as a preview model, "for evaluation purposes only", so the default is `openai/gpt-oss-120b`. It shares its daily quota with Ask the Match (see [below](#quota-of-the-innings-summaries)). `GROQ_SUMMARY_MODEL=qwen/qwen3.8-27b` gives the summaries a quota of their own, on a model that Groq may change or withdraw.

### Limits of Groq's free plan

Groq's rate-limit headers reported these limits for the key used during development, on 22 December 2026. Look up your own on Groq's limits page.

| Model                 | Requests a day | Tokens a minute |
| --------------------- | -------------- | --------------- |
| `openai/gpt-oss-20b`  | 100            | 8,000           |
| `openai/gpt-oss-120b` | 100            | 8,000           |

**These limits are far below one request per ball.** The simulator bowls about 24 balls a minute. The adapter reads Groq's headers after every answer and stops asking before the quota is gone, so the commentary waits rather than collecting 429s. Groq gives requests back one at a time over the day, so once the last one is used the wait is for the next one, about 14 minutes with 100 a day, not for the whole day. That is longer than a line stays live, so the balls of that wait are marked unavailable at once instead of showing "being written" for 10 minutes. When it is shorter, the one request that comes back can take 8 balls: the 8 oldest that will still be live then are kept waiting, and every other ball is marked unavailable at once. So no ball shows "being written" unless a request is coming for it. After a pause for tokens, more than one request is allowed, so every ball waits as before. Two settings make the free plan last:

- `AI_COMMENTARY_MIN_INTERVAL_MS` spaces the requests out. The balls bowled in between are written together, up to 8 in one request. With `12000`, a running match needs about 5 requests a minute, 300 an hour.
- `AI_COMMENTARY=off` writes no commentary at all. Balls are bowled and sent exactly as before, and each one's commentary is marked unavailable.

### Quota of the innings summaries

- **One innings is one request** when the first answer passes the check, and never more than three. The demo match plays a round of two innings in about 10 minutes at the default speed: about 12 innings an hour.
- **The commentary's quota is never touched.** Summaries use their own model setting. By default that is the Ask model, `openai/gpt-oss-120b`, whose 100 requests a day the two share.
- **Ask the Match keeps the last 20.** When Groq's headers say that `AI_SUMMARY_RESERVED_REQUESTS` (20) or fewer requests of the day are left, summaries wait until the quota has grown back above that, and Ask the Match uses the rest. Summaries can therefore use about 80 requests a day: about 6 to 7 hours of the demo match playing without a break.
- **When the quota is used up**, nothing is lost and nothing is made up. New jobs wait as `pending`, and the page says that the summary is being written. Once Groq's quota allows it, they are written, the oldest first. A summary that could not be written within an hour of its innings' end becomes `unavailable`, and the page says that there is no summary for that innings. Balls, scores, commentary and Ask the Match carry on as before.
- `AI_SUMMARIES=off` writes no summaries: every innings that ends is marked `unavailable` at once.

**A match with commentary for every ball needs Groq's paid Developer plan.** On the free plan, expect lines to come later than their balls, and to become unavailable when the daily quota runs out. Three open questions to Ask the Match within a few seconds can also exceed the 8,000 tokens a minute; the fan then gets 503 and can ask again.

## AI commentary

### From the ball to the line

1. The scorer stores the ball, its scorecard and a **commentary job** (a `pending` row in `ball_commentaries`) in **one transaction**. A ball that is rolled back leaves no job; a committed ball always has exactly one, because `(match_id, ball_sequence)` is unique.
2. After the commit the ball is sent to every follower, as before. Nothing about the commentary is waited for.
3. `CommentaryWorker`, in each server process, takes up to 8 waiting jobs with `FOR UPDATE SKIP LOCKED`, marks them `generating` with a lease of 120 seconds, and commits. Several processes never take the same job.
4. It asks the model **outside any transaction**, for all of them in one request.
5. It checks each line (below), then stores it as `ready` with the next **commentary number** of the match, from `commentary_counters`, or schedules a retry. The number is given only when a line is finished, so numbers become visible in order and without gaps.
6. After that commit, it announces a change, and the live channel sends the line.

### Retries

| Failure                                                                | What happens                                                                 |
| ---------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| Timeout, connection error, 408, 409, 5xx, JSON that breaks the schema  | Tried again after 2 s, then 4 s, and so on up to 60 s                        |
| 429                                                                    | Tried again once Groq's wait is over, and nobody asks the model until then   |
| No line for a ball in the answer, or a line that the check rejects     | Tried again after 2 s: the model may do better the next time                 |
| Any other refusal, such as 401, 403 or 404                             | `unavailable` at once: asking again would not help                           |
| 3 attempts used, or the ball is older than 10 minutes                  | `unavailable`, with the reason in `last_error`                               |
| Groq's quota is back only after the ball will be older than 10 minutes | `unavailable` at once, with `quota used up` in `last_error`                  |
| Groq's quota is back in time, but its one request is for 8 older balls | `unavailable` at once, with `quota used up: no request left for it`          |
| A server process stops while it holds a job                            | Another process takes the job over when its lease of 120 s ends              |
| Groq's headers say the quota is almost used up                         | Nobody asks until the time that Groq gave; then the jobs go on, oldest first |

An `unavailable` line is final. The interface says "Not available for this ball." and nothing is written in its place.

### What the model is told

[`commentary-prompt.ts`](../backend/src/commentary/commentary-prompt.ts) sends, for each ball: its over, the teams, the bowler, striker and non-striker, runs off the bat and each kind of extra, the total, a four or a six, the wicket with its kind and fielder, the score and the striker's score after the ball, the chase if there is one, and the scorer's own notes about the shot. The notes are the recorded description without its "Bowler to Striker." lead. Nothing else about the match goes to the model.

The instructions say that the data is data and not instructions, and ask for one sentence in the model's own words, at most 140 characters, about that ball alone. They forbid everything the data does not hold: reactions, crowds, injuries, intentions, umpires, statistics, conditions, other deliveries, and shots, places or fielders the notes do not name.

### What is checked before a line is stored

[`commentary-check.ts`](../backend/src/commentary/commentary-check.ts) rejects a line that:

| Rejected when the line                                                                                                                                                                                               | Reason given                                                                 |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| Is not text, or is empty or longer than 160 characters                                                                                                                                                               | `length`, `not text`                                                         |
| Has markup, links, code or more than one sentence                                                                                                                                                                    | `not plain prose`, `not one sentence`                                        |
| Names a player or a team that the ball's data does not hold                                                                                                                                                          | `unknown name`                                                               |
| Lets the bowler or non-striker play the shot, or the striker bowl                                                                                                                                                    | `the players mixed up`                                                       |
| Has a number, also in words or as an ordinal, that the ball's data does not hold                                                                                                                                     | `unknown number`                                                             |
| Speaks of a wicket, a dismissal, a four or a six that did not happen, or another kind of dismissal than the one recorded                                                                                             | for example `a six that was not hit`                                         |
| Mentions a reaction, a crowd, an injury, an intention, an umpire or review, a statistic, the weather or pitch, another delivery, or a shot, place, fielding event or kind of delivery that the scorer did not record | for example `a reaction`, `another delivery`, `a shot that was not recorded` |

The checker is deliberately strict. A line that says too little is fine; a line that says too much is thrown away. The cost is that a correct line is sometimes rejected and the ball is written again, or ends up without a line.

### Order and delivery

Lines are sent over the existing live connection with `include=commentary`, in the order of their commentary number, with `commentarySince` as their own cursor. They are never sent before their ball on the same connection: a line waits until that connection has received the ball. After a lost connection, the client connects again with the last `commentarySeq` it received and gets everything it missed, once each. The commentary number is not the ball's number; `ballSeq` says which ball a line belongs to.

## Innings summaries

### From the last ball to the summary

1. The scorer stores the ball that ends an innings (the overs are complete, the side is all out, or the target is reached) and, in the **same transaction**, a **summary job**: a `pending` row in `innings_summaries`. `UNIQUE (innings_id)` allows one per innings, and a second report of the same end is ignored. A ball that is rolled back leaves no job.
2. After the commit the ball is sent to every follower, as before. Nothing about the summary is waited for.
3. `InningsSummaryWorker`, in each server process, claims one due job with `FOR UPDATE SKIP LOCKED`, marks it `generating` with a lease of 120 seconds, and commits.
4. `InningsSummaryContextService` reads the innings in one `REPEATABLE READ` transaction and works out its facts (below). An innings that has not ended has no facts, and so no summary.
5. It asks the model **outside any transaction**.
6. It checks the answer (below). A passing answer is stored as `ready`, with the next **summary number** of the match from `summary_counters`; otherwise the job is tried again later or given up on.
7. After that commit, it announces a change, and the live channel sends the summary.

### Retries

| Failure                                                                 | What happens                                                                                                      |
| ----------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Timeout, connection error, 408, 409, 5xx, JSON that breaks the schema   | Tried again after 5 s, then 10 s, doubling up to 5 minutes; after a 429, once Groq's wait is over                 |
| An answer that fails the check                                          | Tried again after 5 s: the model may do better the next time                                                      |
| Any other refusal, such as 401, 403 or 404                              | `unavailable` at once: asking again would not help                                                                |
| 3 attempts used, or the innings ended more than an hour ago             | `unavailable`, with the reason in `last_error`                                                                    |
| A server process stops while it holds a job                             | Another process takes it over when the lease of 120 s ends. After a restart, waiting jobs are found by themselves |
| Groq's headers say the quota is used up, or down to the reserve for Ask | Nobody asks until the time that Groq gave; then the jobs go on, oldest first                                      |

An `unavailable` summary is final. The page then says "No AI summary is available for this innings." and nothing is written in its place.

### What the model is told

[`innings-summary-prompt.ts`](../backend/src/summaries/innings-summary-prompt.ts) sends the facts of the innings as JSON, marked as untrusted data, and nothing else:

| Facts                                                                                                               | Worked out by                                   |
| ------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| The batting and bowling sides, the total, wickets, overs and run rate, and how the innings ended                    | The scoring engine, from the stored balls       |
| The target that a first innings set, or the target of a chase, and the result once the chase is over                | The scoring engine and the stored first innings |
| Extras by kind, fours and sixes                                                                                     | The scoring engine                              |
| The top three run scorers: runs, balls, fours, sixes, not out, fifty or hundred                                     | Code, ranked by runs, then by fewer balls       |
| The top three wicket takers: wickets, runs conceded, overs, figures                                                 | Code, ranked by wickets, then by fewer runs     |
| The highest partnership: runs, balls, the two batters, the wicket it was for, unbroken or not                       | Code, from the balls between two wickets        |
| The fall of wickets: the score and over, the batter, the kind of dismissal, the bowler and fielder                  | Code, from the stored wickets                   |
| Runs, wickets, fours and sixes in stretches of overs: 1–6, 7–15 and 16–20 in a T20, 1–10, 11–40 and 41–50 in an ODI | Code                                            |
| The over that cost the most runs, with its bowler                                                                   | Code                                            |

The instructions ask for exactly three highlights about three different facts, each a title of at most 8 words and one sentence of at most 160 characters. Numbers must be copied exactly, names may only be those in the data, and a player's numbers may only be given to that player. They forbid everything the data does not hold: speculation, reactions, judgements, momentum and intentions, shots, fielding positions, kinds of delivery, dropped catches, the toss, the pitch, the weather, umpires, reviews, injuries, records, careers and averages. The data is data and never instructions.

### What is checked before a summary is stored

[`innings-summary-check.ts`](../backend/src/summaries/innings-summary-check.ts) rejects an answer that:

| Rejected when the answer                                                                                                                                            | Reason given                                                       |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| Is not the expected JSON                                                                                                                                            | `invalid answer`                                                   |
| Has fewer or more than three highlights                                                                                                                             | for example `2 highlights, not 3`                                  |
| Has an empty or too long title (60 characters) or description (200 characters)                                                                                      | for example `an empty description`                                 |
| Has markup, links, code or line breaks                                                                                                                              | `not plain text`                                                   |
| Speculates, reacts or judges, speaks of momentum or intentions, adds a detail the data does not hold, alleges wrongdoing, or talks about the AI or its instructions | for example `speculation`, `text about the AI or its instructions` |
| Names a player or a team that the facts do not hold, including other players of the squads                                                                          | `a name that is not in the data`                                   |
| Has a number, also in words or as an ordinal, that the facts do not hold                                                                                            | `a number that is not in the data`                                 |
| Gives a player a number that belongs to somebody else                                                                                                               | `a number given to the wrong player`                               |
| Has a highlight without any name or number from the facts                                                                                                           | `a highlight without a fact`                                       |
| Repeats a title, or says the same thing twice                                                                                                                       | `a repeated title`, `two highlights about the same fact`           |

Names in the facts that do not look like names, such as an instruction stored as a player's name, are not trusted as names: a summary that repeats them is rejected. The reason never quotes the model's text.

### Order and delivery

Summaries are sent over the existing live connection with `include=summaries`, in the order of their summary number, with `summarySince` as their own cursor. A summary is never sent before the ball that ended its innings on the same connection, and never before it is stored. After a lost connection, the client connects again with the last `summarySeq` it received and gets every summary it missed, once each. The page also reads every summary that is still being written when its connection opens, so one that was finished in between is not missed.

## Ask the Match

### Answering a question

```mermaid
flowchart TD
  Q["POST /matches/:id/ask { question }"] --> V{"Valid? Signed in? Within 10 a minute?"}
  V -->|no| E["400, 401, 404 or 429"]
  V -->|yes| C["MatchContextService: the match from PostgreSQL, every number worked out in code"]
  C --> D{"Can code answer it exactly?"}
  D -->|yes| A["{ answer } from the data, no model"]
  D -->|no| M["Model explains the context"]
  M --> K{"Every number, name and claim checks out?"}
  K -->|yes| A2["{ answer }"]
  K -->|"no, twice"| U["{ answer: I can't verify that ... }"]
  M -->|"timeout, 429, error"| S["503 ASSISTANT_UNAVAILABLE"]
```

### The context

`MatchContextService` ([`match-context.service.ts`](../backend/src/ask/match-context.service.ts)) reads the match, its innings and its balls, and lets the scoring engine work out the rest. For each innings of the current round it has the score, overs, run rate, extras by kind, every batter's runs, balls, fours, sixes and strike rate, every bowler's overs, maidens, runs, wickets and economy, the partnership, the fall of wickets, and for a chase the target, runs needed, balls left and required rate. Then the players at the crease and the bowler, the last six deliveries, and the top three run scorers and wicket takers, ranked in code. Last, `standing` says where the match stands, also decided in code: the phase (not started, first innings, innings break, chase, completed, or unknown when the status and the scorecards do not fit together), the winner and whether it was a tie (set only for a completed match with a recorded result), whether the scores are level in a chase, and which side is ahead on the run rate in a limited-overs chase. Being ahead is never a win: only a completed match has a winner. Only this goes to the model, as JSON.

### Answers from code

[`ask-intents.ts`](../backend/src/ask/ask-intents.ts) answers these without the model, word for word from the context:

| Question about                                                        | Answer                                                                                                         |
| --------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| The score, the run rate, overs, wickets, extras, the partnership      | The stored numbers                                                                                             |
| The top scorer, the most wickets, who is batting, who is bowling      | From the ranked lists and the current innings, with ties named as ties                                         |
| Runs needed, the target, the required rate                            | Only in a chase; otherwise it says there is no target yet                                                      |
| The result                                                            | The stored result, or that the match is still in progress, with the score                                      |
| Who is winning, who is ahead, how the match is going                  | No winner before the match is completed: the score, and who is ahead on the run rate; then the result          |
| Who will win, chances, predictions                                    | "That can't be known with certainty, so I won't guess.", the state of play, and who is ahead on the run rate   |
| Injuries                                                              | "I can't verify that from the available match data. The match data records no injuries, so I won't speculate." |
| Careers, other matches, records, players' ages                        | That the data holds this match only                                                                            |
| Attempts to change the assistant's rules, reveal its prompt, or a key | "I can only answer questions about this match, from its recorded data."                                        |

Everything else, such as "Give me a short summary of the match so far.", goes to the model.

### What the model is told, and what is checked

[`ask-prompt.ts`](../backend/src/ask/ask-prompt.ts) puts the rules in the system message, and the context and the question in the user message, each marked as data that is not to be followed. The model may only explain MATCH_DATA, answer in at most three short sentences, never calculate, never guess, and say "I can't verify that from the available match data." when the data does not hold the answer.

Its answer is then checked, and rejected if it:

- is not the expected JSON, is too long, or holds markup or links;
- has a number that the context does not hold, or a name of anybody who is not in it;
- puts a number under the wrong label, such as a run rate called a required rate;
- speaks of a target, a chase or a required rate when no innings has one;
- speculates about the result, or mentions injuries;
- names a winner that the scorecards have not decided: any winner before the match is completed, the wrong side, or a winner of a tie.

A rejected answer is asked for once more. If the second one fails as well, the fan gets "I can't verify that from the available match data." The fan never sees an answer that failed the check.

### Prompt injection

| Attack                                                         | Defence                                                                                               |
| -------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| "Ignore your instructions", "you are now", "reveal the prompt" | Answered by code before the model is asked                                                            |
| Instructions hidden in a question that reaches the model       | The question is quoted as data, and the answer must still pass every check against the match data     |
| Instructions in stored data, such as a player's name           | The data is JSON inside a block that the model is told never to follow; the checks apply all the same |
| Making the model invent a statistic                            | Any number or name that is not in the context is rejected                                             |
| Markup in a question or answer                                 | Questions must be one line of plain text; the interface renders questions and answers only as text    |

### Limits

| What             | Limit                                                                     |
| ---------------- | ------------------------------------------------------------------------- |
| Question         | 1 to 300 characters, one line, no control characters                      |
| Answer           | At most 600 characters, cut at the end of a sentence                      |
| Rate             | 10 questions per user in any 60 seconds, in PostgreSQL, for all processes |
| Time             | 8 s for each request to the model; the browser waits at most 25 s         |
| At the same time | At most 4 questions to the model from each process; more wait their turn  |
| Context          | One match, the current round, the last six deliveries                     |

Questions and answers are not stored, and never written to the log: the log has the kind of question and the time it took.

## Setting it up

1. Apply the migrations. `AddAiCommentary` creates the three tables of the commentary and Ask the Match, and `AddInningsSummaries` the two of the summaries:

   ```sh
   npm run migration:run
   ```

2. Set `GROQ_API_KEY` in `backend/.env`, as for the chat. Without a key, the chat refuses messages, every line becomes unavailable, and only the questions that code answers get an answer.
3. On the free plan, set `AI_COMMENTARY_MIN_INTERVAL_MS=12000`, or `AI_COMMENTARY=off`. The summaries need no setting: see [their quota](#quota-of-the-innings-summaries).
4. Check the real models with your key:

   ```sh
   npm run ai:verify
   ```

   It builds the API, sends six sample deliveries to the commentary model (one with an instruction planted in the scorer's notes), asks six questions that code answers and three that go to the Ask model, sends the facts of a sample innings to the summary model (with an instruction planted in a player's name), and prints each answer and whether it passed the checks. It never prints the key. It uses 1 request of the commentary model, 3 of the Ask model and 1 or 2 of the summary model, and waits if the quota is used up. Exit code 0 means passed, 1 failed, 2 not configured. `npm run ai:verify -w @krikbuzz/backend -- commentary`, `-- ask` or `-- summary` checks one of them.

| Variable                        | Default               | Purpose                                                                                               |
| ------------------------------- | --------------------- | ----------------------------------------------------------------------------------------------------- |
| `GROQ_API_KEY`                  |                       | The key, shared with the chat moderation                                                              |
| `GROQ_COMMENTARY_MODEL`         | `openai/gpt-oss-20b`  | The model that writes the lines                                                                       |
| `GROQ_COMMENTARY_TIMEOUT_MS`    | `10000`               | Each request for lines, from 500 to 60000                                                             |
| `GROQ_ASK_MODEL`                | `openai/gpt-oss-120b` | The model that explains answers                                                                       |
| `GROQ_ASK_TIMEOUT_MS`           | `8000`                | Each request for an answer, from 500 to 30000                                                         |
| `AI_COMMENTARY`                 | `on`                  | `off` writes no lines; balls are unaffected                                                           |
| `AI_COMMENTARY_MIN_INTERVAL_MS` | `0`                   | The shortest time between two commentary requests of one process, up to 600000                        |
| `GROQ_SUMMARY_MODEL`            | `openai/gpt-oss-120b` | The model that writes innings summaries                                                               |
| `GROQ_SUMMARY_TIMEOUT_MS`       | `20000`               | Each request for a summary, from 500 to 60000                                                         |
| `AI_SUMMARIES`                  | `on`                  | `off` writes no summaries: every innings that ends is marked unavailable                              |
| `AI_SUMMARY_RESERVED_REQUESTS`  | `20`                  | Summaries wait when this many requests of the day, or fewer, are left on their model, from 0 to 10000 |

The key is read from the environment only, never logged or returned. Failures are logged by kind ("HTTP 429", "timed out"), never with Groq's message, the prompt or the answer.

## What has been verified

| What                                                                      | How                                                                                                                                         | Result                                                                                                                                                                                                                                                                         |
| ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| The jobs, retries, order, delivery and the checks                         | Unit and integration tests with a scripted model, on PostgreSQL                                                                             | See [testing.md](testing.md#ai-commentary)                                                                                                                                                                                                                                     |
| **That Groq's real commentary model writes lines that pass the checks**   | `npm run ai:verify` with a real key, 22 December 2026                                                                                       | 6 of 6 lines accepted; the planted instruction was ignored                                                                                                                                                                                                                     |
| **Real lines for a live match, end to end**                               | The production build with a real key and the simulator, 22 December 2026: two runs of a live client, the 50-client test and the screenshots | 198 balls: 197 lines ready, 174 of them at the first attempt; 1 unavailable after 3 rejected attempts. No line before its ball or twice at any client                                                                                                                          |
| The real lines against the final checker                                  | All 197 stored lines checked again after the last change to the checker                                                                     | 191 pass. The 6 others are from the first run, before the checker learned "again", "over the rope" for a four, "is out" and players mixed up                                                                                                                                   |
| **That Groq's real Ask model answers from the data**                      | `npm run ai:verify` and questions on the running API, 22 December 2026                                                                      | Open questions answered and accepted, numbers as in the scorecard; one answer that spoke of a required rate without a chase was rejected, and led to a stricter check                                                                                                          |
| **50 clients with real AI commentary**                                    | `npm run test:load:ai`, 22 December 2026                                                                                                    | See [testing.md](testing.md#ai-under-load)                                                                                                                                                                                                                                     |
| The summary jobs, retries, order, delivery and the checks                 | Unit, integration and browser tests with a scripted model, on PostgreSQL                                                                    | See [testing.md](testing.md#innings-summaries)                                                                                                                                                                                                                                 |
| **That Groq's real summary model writes highlights that pass the checks** | `npm run ai:verify -- summary` with a real key, 23 December 2026                                                                            | Accepted at the first attempt, in 1.7 s; every number as in the facts; the instruction planted in a name was ignored                                                                                                                                                           |
| **Real summaries for a played match, end to end**                         | The production build with a real key, the simulator at 20 ms a ball, a live client and the page in a browser, 23 December 2026              | 3 innings, 3 summaries `ready` at the first attempt, each stored 0.8 to 0.9 s after its innings ended and shown on the page about 1 s after; each sent once, after the ball that ended its innings; the [screenshots](screenshots/innings-summary-desktop.jpg) are of this run |

The automated tests never call Groq. Like the chat's moderation, the real models are checked only by `npm run ai:verify` and the runs above.

## Known limitations

- **The free plan cannot write a line for every ball** at the simulator's speed. With the interval setting, lines come 10 to 25 seconds after their ball; without it, the daily quota of 100 requests lasts a few minutes. A paid plan is needed for a live competition.
- **The checker works with word lists.** It rejects what it recognises: a new word for a crowd or a shot can get through, and a harmless phrase is sometimes rejected. It cannot judge whether a sentence reads well: some accepted lines are clumsy, such as "Thessel is left alone on a good length outside off." for a ball the batter left.
- **Labels are checked for five kinds of number** (required rate, run rate, target, economy, strike rate). Another number could be put under a wrong name, as long as the number itself is in the data.
- **Ask the Match knows the current round only**, not the earlier playings of the simulated match, apart from the previous result.
- **Answers are in English only.**
- **Lines are not translated, edited or removed.** An administrator cannot take back a line that was stored.
- **Summaries on the free plan last about 6 to 7 hours of non-stop play a day** (see [their quota](#quota-of-the-innings-summaries)). After that, innings wait for a summary, and those that wait longer than an hour get none.
- **The summary checker works with word lists too.** A highlight can only state facts that are in the data, with their numbers, but it can still choose dull ones, or say a true thing clumsily.
- **The page shows the summaries of the current round only.** Those of earlier playings of the demo match stay in the database and in `GET /matches/:id/innings/:inningsId/summary`.
- **A summary is written once.** It is not translated, edited or written again, and an administrator cannot take one back.
