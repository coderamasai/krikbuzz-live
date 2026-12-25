# Wicket alerts and the offline scorecard

Two features of the web client and the API, built only with open standards and free, open-source software:

- **Wicket alerts.** A signed-in fan can ask for a push notification on this device whenever a wicket falls in a match, even while Krikbuzz Live is closed. They use the Web Push standard with VAPID keys and the `web-push` library; no paid service is involved.
- **An installable app with an offline scorecard.** The web client can be installed like an app, opens without a network, and then shows the last score this device saved, marked as an old copy.

**Status.** Both are deployed with commit `a148a5b`: the web client on Vercel, and the API on Render with its VAPID keys. The migrations `AddWicketAlerts` and `AddWicketAlertDeliveries` are applied to the production database on Neon and verified.

- **Checked by hand in production:** Chrome on Windows received the notification of a real wicket, on 25 December 2026.
- **Checked by automated tests:** everything listed in [testing.md](testing.md#wicket-alerts), with stand-ins for the push service. Retries, recovery after a crash, installing and the offline scorecard rest on these tests; no check by hand in production is recorded for them.

## What a fan sees

**Wicket alerts.** The bell in the header opens the notifications panel. It has a switch, **Wicket alerts on this device**, for the match on screen, or else the featured match.

- Turning it on asks the browser for permission, then and only then. A refusal leaves the switch off and says how to allow notifications in the browser's site settings.
- The notification has the batting side's code and score as its title, such as "Wicket! CMC 87/3", and says who is out, how, and the score after that ball: "‹batter› c ‹fielder› b ‹bowler›. Coromandel Comets are 87/3 after 9.4 overs." Clicking it opens the match, in a window that is already open if there is one.
- Turning the switch off stops the alerts of that match on this device. Each match is switched on its own.
- The panel says when alerts cannot work and why: not logged in, notifications blocked, a browser without push, Safari on iPhone and iPad before the app is added to the Home Screen, or a server without VAPID keys.

**Installing.** Chrome and Edge offer **Install** in the address bar or the browser menu, Android browsers offer **Install app** or **Add to Home screen**, Safari on macOS offers **File > Add to Dock**, and Safari on iPhone and iPad offers **Share > Add to Home Screen**. The app opens in its own window, with its own icon.

**Offline.** Without a network, every page shows an **OFFLINE** banner. A match page shows the last score this device saved, headed "Saved copy · not live", with the time it was saved and the warning that it may be out of date: the teams, the status, the batting side and its innings, runs and wickets, overs, run rate, and the target and runs required in a chase. Nothing on the page says live. A page that was already open keeps the score it had; a match in play is then marked "Not updating" instead of live. When the network is back, the page fetches the match and reconnects, and the current score replaces the saved one.

## How wicket alerts work

```mermaid
sequenceDiagram
  participant S as MatchScorer
  participant DB as PostgreSQL
  participant H as LiveHub
  participant W as WicketAlertWorker
  participant P as Push service
  participant B as Service worker
  S->>DB: Ball, scorecard and, for a wicket that somebody follows, an alert, COMMIT
  S-)H: "demo has changed"
  S-)W: Something is due
  W->>DB: Hand the alert out: the message, and one pending delivery for each browser, COMMIT
  W->>DB: Claim due deliveries: sending, with a lease of 60 seconds (SKIP LOCKED), COMMIT
  W->>P: An encrypted message, signed with VAPID, no transaction open
  alt 201: taken
    W->>DB: The delivery is sent
  else timeout, 429 or 5xx
    W->>DB: The delivery is pending again, due after 5, 10, 20 seconds and so on
  else 404 or 410
    W->>DB: Delete the subscription, and its deliveries with it
  else any other refusal
    W->>DB: The delivery has failed
  end
  P-)B: push
  B->>B: showNotification, tag wicket-{match}-{ball}
```

**The alert is written with the ball.** `MatchScorer` stores a row in `wicket_alerts` in the transaction that stores a ball with a wicket, but only if somebody follows the match. Its primary key is the ball, so a wicket can never have two alerts, and a ball that is rolled back has none. The insert runs inside a savepoint: if it fails, for example because the migration has not been applied, the savepoint is rolled back, the ball is stored and sent as always, and the log says once that the tables are missing.

**Nothing waits for a push service.** The ball is sent to clients when its transaction commits. The worker starts afterwards, claims deliveries in a short statement, and sends with no transaction and no lock open, at most 8 messages at a time. An attempt ends after 10 seconds without a sign of life, and after 20 seconds in any case. The worker uses at most two database connections at a time, however many browsers there are. A test sends alerts to a push service that hangs and to one that throws while balls are bowled, and every ball is stored and sent in order.

**An alert stays open until it has arrived.** The worker hands an alert out once: it stores the message and one row in `wicket_alert_deliveries` for each browser that followed the match when the wicket fell, in one statement. From then on each browser has its own state, and one that fails does not affect the others:

| State     | Meaning                                                                          |
| --------- | -------------------------------------------------------------------------------- |
| `pending` | Waits for its first or next attempt                                              |
| `sending` | A process has claimed it, until its lease ends                                   |
| `sent`    | The push service has taken the message. Only this answer makes a delivery `sent` |
| `failed`  | The push service refused the message for good, or all 16 attempts were used up   |
| `expired` | The wicket fell more than an hour ago, so it is no longer news                   |

**What may pass is tried again.** A network error, a timeout, and the answers 408, 425, 429 and 5xx put the delivery back to `pending`. It is due again after 5, 10, 20, 40, 80 and 160 seconds, and then every 5 minutes: at most 16 attempts, over about 50 minutes. If the push service asks for more time with `Retry-After`, that is respected, up to 15 minutes. Any other refusal, such as 400, 403 or 413, would only repeat, so the delivery has `failed` at once and the subscription is kept.

**A crash loses nothing that was stored.** Wherever a process dies, the next one goes on, whether it is the same server started again or another one:

- Before the alert was handed out: it is still `pending`, and is handed out.
- While a message was being sent: the delivery stays `sending` until its lease of 60 seconds ends. Then it is `pending` again and due at once. An attempt counts when it starts, so a message that crashes the server cannot do so for ever.
- After it was `sent`: nothing is repeated.

In an ordinary restart, the process first waits for the answers to the messages that are on their way, so nothing is cut short.

**Duplicates are prevented where that is possible.** A wicket has one alert, a browser has one delivery of it, and `FOR UPDATE SKIP LOCKED` and the lease let one process at a time send it; these are keys and conditions in the database, so they hold for any number of processes. One gap cannot be closed: if a process dies after the push service has taken a message and before that is stored, nobody can know, and the message is sent again. Every attempt therefore carries the same name, `wicket-{match}-{ball}`. As the `Topic` of the request (hashed, because the push service can read it) it makes the push service replace a copy that the browser has not picked up yet, and as the tag of the notification it makes a second copy replace the first on the screen instead of standing next to it.

**Old news is dropped.** One hour after the wicket, whatever is still open becomes `expired`. Push services are told to drop a message they cannot deliver to the browser within 5 minutes (`TTL: 300`), and to deliver it at once (`Urgency: high`).

**Browsers that are gone are removed.** A push service that answers 404 or 410 no longer knows the browser. Its subscription is deleted, with everything that still waited for it.

**What happened can be looked up.** When no delivery of an alert is open any more, the alert is `sent`, or `failed` if it reached nobody, with the number of browsers that got it (`delivered`), did not (`failed`) and were removed (`removed`). The deliveries themselves are kept for a day after they finish, with the kind of their last failure. The log reports a push service's kind of failure once, such as `HTTP 503`, and again when it works, with the name of the service but never the address of a browser. It also names each wicket that did not reach everybody.

**What a notification contains.** Only public facts of the match: the match ID, the ball's number, and a title and text built from the stored ball, the innings and the players' names, which are the same for every fan. Nothing about the fan who receives it. The message is encrypted for the browser (RFC 8291, `aes128gcm`), so the push service cannot read it.

**What is stored about a browser.** Its push service address, its public key and its authentication secret, with the fan and the match. The address is secret, because whoever has it may send that browser messages: it is never logged and never sent back by the API. Only addresses of known push services are accepted (`fcm.googleapis.com`, `android.googleapis.com`, `push.services.mozilla.com`, `notify.windows.com`, `push.apple.com` and their subdomains, over HTTPS), so the API cannot be made to send requests to other hosts. A browser follows a match once, for the fan who subscribed it last. A fan keeps the newest 5 browsers for each match, and loses them all when the account is deleted.

**Without VAPID keys** the API runs as always. `GET /api/push/key` and subscribing answer 503 with `code: "PUSH_UNAVAILABLE"`, the panel says that alerts are not available on this server, new alerts are marked `skipped`, and the log says once at startup: `Push notifications are off: set VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY and VAPID_SUBJECT to send wicket alerts.`

**Several processes.** Each runs a worker; `SKIP LOCKED` shares the deliveries between them, and each takes up what a crashed one left behind. The rate limit for subscribing, 10 changes a minute for each fan, is kept in PostgreSQL and shared too.

## VAPID keys

VAPID keys identify this server to the push services. Generate a pair once, with the library the API uses:

```sh
npx -w @krikbuzz/backend web-push generate-vapid-keys
```

It prints a public key of 87 characters and a private key of 43. Set them, with a contact for the push services, in `backend/.env` for a local server, or in the host's environment:

| Variable            | Value                                                                     |
| ------------------- | ------------------------------------------------------------------------- |
| `VAPID_PUBLIC_KEY`  | The public key                                                            |
| `VAPID_PRIVATE_KEY` | The private key. A secret                                                 |
| `VAPID_SUBJECT`     | `mailto:` and an address that push services may write to, or an https URL |

Set all three or none: the API does not start with only some of them, and it names the variables at fault, never their values.

- **The private key stays on the server.** No frontend variable holds a key. The browser asks `GET /api/push/key` for the public key when the fan turns alerts on, so the frontend build does not change with the keys.
- **Keep the keys.** Subscriptions are made for one public key. With new keys, push services refuse the old subscriptions, and every fan has to turn alerts off and on again.
- **Use other keys in each environment**, and never commit them.

## Turning it on in production

Steps 1 to 3 are done for the public deployment, with the web client on Vercel, the API on Render and PostgreSQL on Neon. Of the checks in step 4, the notification for a real wicket is recorded, in Chrome on Windows. The steps are kept here for another deployment and for repeating the checks. None of them needs a paid plan.

**1. Apply the migrations to the production database.** From a machine with this version of the code, with the production connection string in the shell only, not in a file:

```powershell
# PowerShell, from the repository root
$env:DATABASE_URL = '<the production connection string>'
$env:DATABASE_SSL = 'true'
npm run migration:show   # without [X]: AddWicketAlerts1798156800000 (unless applied before)
                         # and AddWicketAlertDeliveries1798200000000, no others
npm run migration:run
Remove-Item Env:DATABASE_URL, Env:DATABASE_SSL
```

Values set in the shell take precedence over `backend/.env`, which is not changed. `AddWicketAlerts` adds three tables and a type. `AddWicketAlertDeliveries` adds a table and a type, and a column, a state and rules to the alerts; alerts that an earlier version was sending are put back to `pending`. Nothing else is touched. Apply them before the new version is deployed. Until then it scores balls as always and logs that the tables are missing or out of date; without the first migration subscribing fails, and without the second alerts wait, and are sent if it is applied within the hour.

**2. Set the keys on Render.** In the API's service, under **Environment**, add `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` and `VAPID_SUBJECT`, and save. Render deploys again. After the deploy, the log has `Wicket alerts are sent with Web Push.` and not `Push notifications are off`. `CORS_ORIGINS` already holds the Vercel origin, which the new endpoints need too.

**3. Vercel needs nothing new.** The service worker, the manifest and the icons are files of the build. `frontend/vercel.json` serves `/sw.js` and `/manifest.webmanifest` with `Cache-Control: no-cache`, so a new version is found at once. The site is on HTTPS, which service workers and push need.

**4. Check it in Chrome** on a computer or an Android phone:

1. Open <https://krikbuzz-live-gamma-three.vercel.app/matches/demo> and log in with a fan account.
2. In DevTools, **Application > Manifest** shows the name, the icons and no errors; **Application > Service workers** shows `/sw.js` activated and running.
3. Open the bell, turn on **Wicket alerts on this device** and choose **Allow**. The panel says "Wicket alerts are on." In **Network**, `POST /api/matches/demo/push-subscriptions` answered 201.
4. While the demo match is being played, wait for a wicket: a notification appears with the score. Clicking it opens the match. **Application > Service workers > Push** in DevTools also sends a test message, which shows "Krikbuzz Live" and "Open Krikbuzz Live for the latest score."
5. Turn the switch off: `DELETE /api/matches/demo/push-subscriptions` answers 204, and no more alerts come.
6. For the offline scorecard: **Network > Offline**, then reload. The OFFLINE banner and the saved score appear. Back online, the live score returns.

On Windows, Chrome's notifications must also be allowed in **Settings > System > Notifications**, and Do not disturb must be off. Alerts are proven to work in a deployment only when a notification for a real wicket has appeared. A stored subscription or the test message of DevTools does not prove it, because neither involves a message from the API through the push service. On the public deployment this was seen in Chrome on Windows.

## The installable app

- **Manifest.** `frontend/public/manifest.webmanifest`: name "Krikbuzz Live", short name "Krikbuzz", `display: standalone`, start URL and scope `/`, theme and background `#101820`, icons of 192 and 512 pixels and a maskable one of 512. `index.html` links it, with an Apple touch icon of 180 pixels. A badge of 96 pixels is used for notifications on Android.
- **Service worker.** `frontend/src/sw/sw.ts`, compiled to `dist/sw.js` by [`service-worker-plugin.ts`](../frontend/service-worker-plugin.ts) after each production build, with the list of the build's files and a version made from their contents. It is registered only in production builds (`npm run build`, then `npm run preview`, or a deployment), never by `npm run dev`. In development the panel therefore says that the service worker is not running.
- **Updates.** The browser looks for a new `/sw.js`, past the HTTP cache, on every page load, whenever the app comes back into view, and every hour. A new version installs, takes over at once and deletes the caches of the old one; the page then offers **Reload** with "A new version of Krikbuzz Live is ready." Nobody stays on an old version, and no old file is mixed with new ones, because files are only ever served from the cache of their own build.

## What is cached, and what never is

| What                                                                                  | How                                                                                                                                         |
| ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| The files of the build: `index.html`, scripts, styles, fonts, images, icons, manifest | Cached when the service worker installs, and served from the cache. Their names change with their content, so a cached copy is always right |
| Pages                                                                                 | From the network while there is one, with a timeout of 5 seconds; then the cached `index.html`, which starts the app                        |
| `/api`, `/ws`, `/sw.js`, any other origin, any request but `GET`                      | Never touched by the service worker, never cached                                                                                           |
| The score of a match                                                                  | Not cached by the service worker. The page saves a copy of its public facts in `localStorage`, below                                        |

**The saved score.** Each time the API or the live connection brings a match, the page saves its public facts: the match ID, teams, competition, status and result, and the current innings with its batting side, runs, wickets, overs, run rate, target, runs required and balls left. It saves the match on screen, and from the list of matches those that are being played. It keeps the three most recently saved matches. A copy is never replaced by one with an older ball, so an answer that was on its way while a newer ball arrived does not go back in time.

**Never saved:** the batting and bowling tables, the ball-by-ball commentary, AI text and answers, the login, the account, predictions, the leaderboard and chat messages. Neither the service worker nor the saved score holds any response of the API; the copy is made from the score the page shows, field by field, and anything else the API adds is left out. (The login token is kept in `localStorage` too, as before, but separately and only while the fan is logged in.)

**Stale data never wins.** The saved copy is shown only when the API cannot be reached and the page has no score of its own. It is never written into the page's data, so it cannot overwrite a newer score. When the network returns, the page fetches the match, reconnects and shows the current score, and saves that one.

## Browser support

| Browser                              | Install                    | Offline scorecard | Wicket alerts                                                     |
| ------------------------------------ | -------------------------- | ----------------- | ----------------------------------------------------------------- |
| Chrome, Edge (desktop)               | Yes                        | Yes               | Yes                                                               |
| Chrome and Samsung Internet, Android | Yes                        | Yes               | Yes                                                               |
| Firefox, desktop and Android         | Android only               | Yes               | Yes                                                               |
| Safari 16 and later, macOS           | Safari 17 and later (Dock) | Yes               | Yes                                                               |
| Safari, iPhone and iPad              | Add to Home Screen         | Yes               | iOS and iPadOS 16.4 and later, only in the app on the Home Screen |
| Brave                                | Yes                        | Yes               | Only with **Use Google services for push messaging** turned on    |

This table follows what the browsers document; it is not a list of tests. Wicket alerts were checked by hand in production in Chrome on Windows. The automated tests run in Chromium, with stand-ins where a real push service would be needed: see [testing.md](testing.md#wicket-alerts). The other browsers in the table have not been tested.

## Known limitations

- **One browser checked with a real push service:** Chrome on Windows. Other browsers and phones have no recorded check: see [Browser support](#browser-support).
- **At least once, not exactly once.** A process that dies between the push service's answer and storing it sends that message again. The second copy replaces the first, but a fan who had already dismissed it sees it again.
- **Sent means taken by the push service,** not seen by the fan. A device that is offline for more than 5 minutes misses the wicket, and settings such as Do not disturb apply.
- **There are limits to trying.** After about 50 minutes of failures, or an hour after the wicket, an alert is given up. After a crash, a message that was being sent waits for its lease to end, about a minute.
- **A push service that hangs slows down the others.** It can take all 8 places of a process for up to 20 seconds at a time. Balls and live updates are not affected.
- **An alert that cannot be stored with its ball is lost,** because the ball must not wait for it: for example, before the migration is applied.
- **Wickets only, match by match,** and only for signed-in fans. Logging out does not turn alerts off on that device; turn them off first. A fan keeps 5 browsers for each match.
- **Keys.** Changing the VAPID keys means every fan has to turn alerts on again.
- **The saved score belongs to one browser** and exists only for matches it has shown while online, three at most. It is the score at that moment, not the ball-by-ball commentary or the batting and bowling tables.
- **Development.** `npm run dev` has no service worker: use a production build to try either feature.
