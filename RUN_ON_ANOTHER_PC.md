# Running Krikbuzz Live on another Windows PC

This guide takes a fresh Windows 10 or 11 computer to a running copy of Krikbuzz Live: the API on <http://localhost:4000/api> and the web app on <http://localhost:5173>, with the demo match playing live.

Follow the steps in order. Every command is for **PowerShell** (press Start, type `PowerShell`, open **Windows PowerShell**). Unless a step says otherwise, run commands from the project folder, the one that holds `package.json`.

Wherever you see `<something>` in angle brackets, replace it, brackets included, with your own value. Never share or commit the passwords and keys you choose.

## 1. System requirements

| Software              | Needed?       | Version                                                                                    | What it is for                                                                        |
| --------------------- | ------------- | ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------- |
| Windows               | **Mandatory** | Windows 10 or 11, 64-bit, on an x64 (Intel or AMD) processor                               | The operating system this guide is written for                                        |
| Node.js               | **Mandatory** | 22.x from **22.22.0** on, or **24.11.0** and later. Recommended: the latest Node.js 22 LTS | Runs the API, the web app's dev server and every project command                      |
| npm                   | **Mandatory** | **10** or later. It comes with Node.js; do not install it separately                       | Installs the project's libraries and runs its scripts                                 |
| PostgreSQL            | **Mandatory** | Recommended: **PostgreSQL 19**. See the note below                                         | The database: matches, balls, users, predictions, chat and AI text                    |
| A web browser         | **Mandatory** | Microsoft Edge (already installed) or Google Chrome                                        | Opens the web app                                                                     |
| Visual Studio Code    | Optional      | Any current version                                                                        | Editing `backend\.env`. Notepad works too                                             |
| Git                   | Optional      | Any current version                                                                        | Only to clone the repository instead of extracting a ZIP                              |
| Groq API key          | Optional      | A free key from Groq                                                                       | Posting in the fan chat, AI ball-by-ball commentary, AI answers and innings summaries |
| Docker Desktop        | Optional      | Any current version                                                                        | Only if you would rather run PostgreSQL in a container than install it                |
| Redis                 | Not needed    | 7 or later, if ever used                                                                   | Only for running several API processes together, which this guide does not do         |
| Playwright's Chromium | Optional      | Installed by a project command                                                             | Only for the browser tests, `npm run test:e2e`                                        |

Notes on the versions:

- **Node.js** versions come from `package.json` (`"node": "^22.22.0 || >=24.11.0"`, `"npm": ">=10"`). The project's `.npmrc` sets `engine-strict=true`, so npm **refuses to install** with any other Node.js version. `.nvmrc` names Node.js 22, and the project was developed with Node.js 22.23.
- **PostgreSQL**: the repository does not pin one exact version. It is developed and tested with **PostgreSQL 19.0**, and its Docker file uses `postgres:19-alpine`, so install 19. The schema needs at least PostgreSQL 13 (it uses `gen_random_uuid()`, built in since 13), but versions 13 to 18 have not been tested.
- **No C++ build tools or Python are needed** on an x64 PC. The one library with native code, `argon2` (password hashing), ships a ready-made Windows x64 build. It has no ready-made build for Windows on ARM, so ARM-based PCs (for example with Snapdragon processors) would need Visual Studio Build Tools and Python to compile it; they are not tested.

## 2. Official download links

| Software                  | Official download page                                                                                                                                                                                 |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Node.js 22 LTS (Windows)  | <https://nodejs.org/en/download> (choose v22, Windows, x64, the `.msi` installer). The latest 22.x installers are also listed at <https://nodejs.org/dist/latest-v22.x/> as `node-v22.<n>.<n>-x64.msi` |
| PostgreSQL 19 (Windows)   | <https://www.postgresql.org/download/windows/>, which links to the EDB installer at <https://www.enterprisedb.com/downloads/postgres-postgresql-downloads> (choose 19, Windows x86-64)                 |
| Visual Studio Code        | <https://code.visualstudio.com/download>                                                                                                                                                               |
| Git for Windows           | <https://git-scm.com/downloads/win>                                                                                                                                                                    |
| Docker Desktop (optional) | <https://www.docker.com/products/docker-desktop/>                                                                                                                                                      |
| Groq API key (optional)   | <https://console.groq.com/keys>                                                                                                                                                                        |

Installing, in this order:

1. **Node.js**: run the `.msi` and accept the defaults. Leave **Add to PATH** selected. You do not need the optional "Tools for Native Modules" (Chocolatey, Python and build tools) on an x64 PC.
2. **PostgreSQL 19**: run the EDB installer.
   - Keep the components **PostgreSQL Server** and **Command Line Tools**. pgAdmin 4 is optional; Stack Builder is not needed (cancel it if it opens at the end).
   - Choose a password for the **`postgres`** administrator account and write it down. You need it in step 6.
   - Keep port **5432** if the installer offers it. If it offers another one (because a PostgreSQL already runs on this PC), note that port and use it wherever this guide says `5432`.
   - Keep the default locale.
3. **Visual Studio Code** and **Git**, if you want them: accept the defaults. In VS Code's installer, keep **Add to PATH** selected so that `code .` works.

**Close every PowerShell window and open a new one** after installing, so that it sees the new programs.

## 3. Verify the installations

Run each command in a new PowerShell window:

```powershell
node --version
npm --version
```

`node` must print `v22.22.0` or a later `v22.x`, or `v24.11.0` or later. `npm` must print `10` or later.

```powershell
psql --version
Get-Service postgresql*
```

`psql` should print `psql (PostgreSQL) 19.x`, and the service (named like `postgresql-x64-19`) should show **Running**.

If PowerShell says `psql` is not recognized, the PostgreSQL tools are not on your PATH. Add them for this window:

```powershell
$env:Path += ';C:\Program Files\PostgreSQL\19\bin'
psql --version
```

To add them for good: Start → type **Edit the system environment variables** → **Environment Variables** → under _User variables_ select **Path** → **Edit** → **New** → `C:\Program Files\PostgreSQL\19\bin` → **OK** three times. Then open a new PowerShell window.

Check that PostgreSQL accepts connections:

```powershell
Test-NetConnection localhost -Port 5432
```

`TcpTestSucceeded : True` means it does.

Optional tools:

```powershell
git --version
code --version
```

If `npm --version` fails with **"npm.ps1 cannot be loaded because running scripts is disabled on this system"**, see [Troubleshooting: PowerShell blocks npm](#powershell-blocks-npm).

## 4. Extract and open the project

1. Extract the project ZIP to a short path that is **not** inside OneDrive, for example `C:\Projects\krikbuzz-live`. (Right-click the ZIP → **Extract All…**.)
2. Go to the folder. If the ZIP had a folder inside a folder, go into the inner one: the right folder is the one that holds `package.json`.

   ```powershell
   Set-Location 'C:\Projects\krikbuzz-live'
   Get-ChildItem
   ```

   You should see `backend`, `frontend`, `packages`, `docs`, `docker`, `package.json`, `package-lock.json` and `README.md`.

3. If the folder you received already contains `backend\.env`, it came from another computer and holds that computer's passwords. Do not use it. Delete it; you create your own in step 7:

   ```powershell
   Test-Path backend\.env
   Remove-Item backend\.env   # only if the line above printed True
   ```

4. Optional: open the folder in VS Code:

   ```powershell
   code .
   ```

## 5. Install the dependencies

From the project folder (the one with `package.json`):

```powershell
npm ci
```

This takes a few minutes the first time and ends with a line like `added … packages`. Messages about funding are harmless.

Why from the root, and why `npm ci`:

- The project is an **npm workspace**: one repository with three packages, `packages/shared`, `backend` and `frontend`, listed under `"workspaces"` in the root `package.json`. One install at the root installs all three and links them together. The API and the web app both import `@krikbuzz/shared`, which npm links into `node_modules\@krikbuzz\shared` from `packages\shared`. Most tools, such as Jest, TypeScript and Prettier, are installed once at the root, and the packages' scripts use them from there.
- **Do not run `npm install` inside `backend`, `frontend` or `packages\shared`.** That would create separate installs and lock files and break the links between the packages.
- `npm ci` installs exactly the versions in `package-lock.json`, and deletes any existing `node_modules` first. A `node_modules` folder copied from another computer is therefore not a problem.

## 6. Set up the database

The API needs one PostgreSQL database and a user that owns it. The steps below create the user `krikbuzz` and the database `krikbuzz_live`. (The automated tests need a second database, `krikbuzz_live_test`; it is optional for running the app.)

### 6.1 Create the user and the database

Connect as the administrator. Enter the `postgres` password that you chose while installing PostgreSQL:

```powershell
psql -U postgres -h localhost
```

The prompt changes to `postgres=#`. Type these lines one at a time:

```sql
CREATE ROLE krikbuzz LOGIN;
\password krikbuzz
CREATE DATABASE krikbuzz_live OWNER krikbuzz;
```

`\password` asks twice for the new user's password, without showing it or saving it in your history. Choose a new password for `krikbuzz` and write it down. **Tip:** a password of only letters and digits saves you the encoding step in 7.2.

Optional, only if you will run the integration or browser tests:

```sql
CREATE DATABASE krikbuzz_live_test OWNER krikbuzz;
```

Leave psql:

```sql
\q
```

### 6.2 Permissions

Making `krikbuzz` the **owner** of the database is all the permission it needs:

- The migrations create tables, types, functions and triggers. The owner of a database may do all of that, and from PostgreSQL 15 on the `public` schema belongs to the database's owner.
- No PostgreSQL extension has to be installed, and `krikbuzz` does not need to be a superuser. Do **not** make it one.

Check that it can connect and create tables:

```powershell
psql -U krikbuzz -h localhost -d krikbuzz_live -c "SELECT current_user, current_database(), has_schema_privilege('public', 'CREATE') AS can_create;"
```

Expect `krikbuzz | krikbuzz_live | t`. If `can_create` is `f`, or the database was created without `OWNER krikbuzz`, run this as `postgres` (`psql -U postgres -h localhost`):

```sql
ALTER DATABASE krikbuzz_live OWNER TO krikbuzz;
```

### 6.3 SSL for local development

Leave SSL **off** for a database on your own computer: `DATABASE_SSL=false` in `backend\.env` (step 7). That is the default.

- PostgreSQL installed with the EDB installer does not offer SSL unless you configure certificates. With `DATABASE_SSL=true`, the API insists on an encrypted connection and checks the server's certificate against the authorities that Node.js trusts, so a local server would be refused.
- Use `DATABASE_SSL=true` only for a hosted database, whose certificate is signed by a public authority.
- Do not add `sslmode=…` to `DATABASE_URL`. `DATABASE_SSL` is the one setting for it.

### 6.4 Alternative: PostgreSQL in Docker (optional)

Skip this if you installed PostgreSQL in 6.1. With Docker Desktop running instead:

```powershell
Copy-Item docker\.env.example docker\.env
notepad docker\.env
```

Set `POSTGRES_PASSWORD` to a password of your choice and save. Then:

```powershell
docker compose -f docker/docker-compose.yml up -d --wait
```

This starts PostgreSQL 19 on port 5432 with the user `krikbuzz` and both databases, `krikbuzz_live` and `krikbuzz_live_test`. If a PostgreSQL already uses port 5432 on this PC, set another `POSTGRES_PORT` in `docker\.env` and use that port in step 7. More detail is in [docs/database.md](docs/database.md).

## 7. Configure the environment

### 7.1 Which `.env` files you need

| File            | Needed?                | Made from                                                   |
| --------------- | ---------------------- | ----------------------------------------------------------- |
| `backend\.env`  | **Mandatory**          | `backend\.env.example`                                      |
| `frontend\.env` | Optional, usually not  | `frontend\.env.example`; the defaults work without the file |
| `docker\.env`   | Only with Docker (6.4) | `docker\.env.example`                                       |

The API reads `backend\.env` when it starts. `.env` files are listed in `.gitignore`, so Git never commits them. Keep it that way.

### 7.2 Create `backend\.env`

```powershell
Copy-Item backend\.env.example backend\.env
notepad backend\.env
```

(Or `code backend\.env` in VS Code.) Edit the file in Notepad or VS Code rather than writing it with PowerShell commands, so that it stays plain UTF-8 text.

Set the two **mandatory** values:

**`DATABASE_URL`**: where the database is, and how to log in:

```ini
DATABASE_URL=postgresql://krikbuzz:<krikbuzz-password>@localhost:5432/krikbuzz_live
```

If the password contains special characters, replace them: `@` → `%40`, `#` → `%23`, `/` → `%2F`, `:` → `%3A`, `%` → `%25`. Use the port you noted in step 2 if it is not 5432.

**`JWT_SECRET`**: a random key, at least 32 characters, that signs logins. Generate one:

```powershell
node -e "console.log(require('node:crypto').randomBytes(48).toString('base64url'))"
```

Paste the output after `JWT_SECRET=`. Use a new one on every computer. Changing it later signs everybody out.

Leave the rest as it is in the example. Save the file.

### 7.3 Every variable explained

**Mandatory**

| Variable       | Meaning                                                                       |
| -------------- | ----------------------------------------------------------------------------- |
| `DATABASE_URL` | PostgreSQL connection string: `postgresql://user:password@host:port/database` |
| `JWT_SECRET`   | Signs login tokens. At least 32 characters; the API does not start without it |

**Already set in the example; keep these values for local development**

| Variable                | Example value           | Meaning                                                      |
| ----------------------- | ----------------------- | ------------------------------------------------------------ |
| `NODE_ENV`              | `development`           | `development`, `test` or `production`                        |
| `PORT`                  | `4000`                  | The port the API listens on                                  |
| `CORS_ORIGINS`          | `http://localhost:5173` | Browser origins allowed to call the API directly             |
| `TRUST_PROXY_HOPS`      | `0`                     | Reverse proxies in front of the API. Keep `0` on your own PC |
| `JWT_TTL_SECONDS`       | `28800`                 | How long a login lasts (8 hours)                             |
| `SIMULATOR_INTERVAL_MS` | `2500`                  | Time between two balls of the demo match (20 to 2800)        |
| `DATABASE_SSL`          | `false`                 | `true` only for a hosted database; see 6.3                   |

**Optional, and commented out in the example** (remove the `#` in front to use one)

| Variable            | Meaning                                                                                                                                                                  |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `TEST_DATABASE_URL` | Only for `npm run test:integration` and `npm run test:e2e`. Must be the separate `krikbuzz_live_test` database: the tests delete its data. Same format as `DATABASE_URL` |
| `REDIS_URL`         | Only for several API processes. Not needed here                                                                                                                          |

**Optional: Groq and AI**

Everything below is optional. Without `GROQ_API_KEY` the app runs fully: matches, the live scorecard, predictions and computed answers all work.

| Without a Groq key                                                                                       |
| -------------------------------------------------------------------------------------------------------- |
| The fan chat can be read, but every new message is refused, because no message is shown unchecked        |
| Each ball's AI commentary line shows "Not available for this ball."                                      |
| Innings summaries show "No AI summary is available for this innings."                                    |
| Ask the Match answers what it can work out from the scorecard; other questions get a "try again" message |

To turn the AI features on, create a key at <https://console.groq.com/keys> and set it. Never commit it or share it:

```ini
GROQ_API_KEY=<your-groq-key>
```

| Variable                                                                                                     | Meaning                                                                                                                          |
| ------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------- |
| `GROQ_API_KEY`                                                                                               | The key for all four AI features: chat moderation, commentary, Ask the Match and innings summaries                               |
| `AI_COMMENTARY`                                                                                              | `on` (default) or `off`. `off` stops commentary requests, to save quota                                                          |
| `AI_COMMENTARY_MIN_INTERVAL_MS`                                                                              | Shortest time between two commentary requests. **Set `12000` on Groq's free plan**, or its daily quota is used up within minutes |
| `AI_SUMMARIES`                                                                                               | `on` (default) or `off`                                                                                                          |
| `AI_SUMMARY_RESERVED_REQUESTS`                                                                               | Requests of the day that summaries leave for Ask the Match (default `20`)                                                        |
| `GROQ_MODERATION_MODEL`, `GROQ_COMMENTARY_MODEL`, `GROQ_ASK_MODEL`, `GROQ_SUMMARY_MODEL`                     | Which Groq model each feature uses. Keep the defaults                                                                            |
| `GROQ_MODERATION_TIMEOUT_MS`, `GROQ_COMMENTARY_TIMEOUT_MS`, `GROQ_ASK_TIMEOUT_MS`, `GROQ_SUMMARY_TIMEOUT_MS` | How long each request may take. Keep the defaults                                                                                |

A sensible setting for the free plan:

```ini
GROQ_API_KEY=<your-groq-key>
AI_COMMENTARY_MIN_INTERVAL_MS=12000
```

The API reads `backend\.env` only when it starts: **restart it after every change** (step 12).

### 7.4 `frontend\.env` (optional)

Not needed. The web app's dev server forwards `/api` and `/ws` to `http://localhost:4000`. Create it only if you change the API's `PORT`:

```powershell
Copy-Item frontend\.env.example frontend\.env
```

Then set `API_PROXY_TARGET=http://localhost:<new-port>`. Never put a secret in a `VITE_` variable: those are built into the public web page.

## 8. Create the database tables (migrations)

With PostgreSQL running and `backend\.env` saved, from the project folder:

```powershell
npm run migration:run
```

This builds the shared package and the API, then applies the 10 migrations in order, from `InitialDatabaseSetup` to `AddWicketAlertDeliveries`. They create every table and add the demo match, `demo`, with its two teams. Each one prints a line that it has been executed successfully.

Check the result:

```powershell
npm run migration:show
```

All 10 migrations should be marked `[X]`. Running `npm run migration:run` again is safe: it applies only those still missing.

Migrations need only `DATABASE_URL`; `JWT_SECRET` is not used for them.

## 9. Run the application

Use **two PowerShell windows**, both in the project folder.

**Window 1: the API.** Start it first:

```powershell
Set-Location 'C:\Projects\krikbuzz-live'
npm run dev:backend
```

Wait until it prints:

```text
API listening on http://localhost:4000/api
```

Without a Groq key it also prints warnings such as `GROQ_API_KEY is not set, so every chat message is refused (503).` and `GROQ_API_KEY is not set, so … gets no AI text.` Without the optional VAPID keys it prints `Push notifications are off: …`; [docs/push-and-offline.md](docs/push-and-offline.md#vapid-keys) says how to make them. All of these are expected.

**Window 2: the web app.** Once the API is up:

```powershell
Set-Location 'C:\Projects\krikbuzz-live'
npm run dev:frontend
```

Wait for Vite's line `Local:   http://localhost:5173/`.

Keep both windows open while you use the app.

About the shared package: both apps import `@krikbuzz/shared`, the API contracts in `packages\shared`, from its compiled `packages\shared\dist` folder. `dev:backend` and `dev:frontend` build it first (`npm run build:shared`), which is why they must be run from the project root. Starting the API first means the two windows do not build it at the same time. If you change anything in `packages\shared\src`, stop both and start them again.

**One window instead:** `npm run dev` builds the shared package once, then runs both, with the API's lines marked `[api]` and the web app's `[web]`. Ctrl+C stops both.

The local addresses:

| What                     | Address                               |
| ------------------------ | ------------------------------------- |
| Web app                  | <http://localhost:5173>               |
| Demo match page          | <http://localhost:5173/matches/demo>  |
| Sign up                  | <http://localhost:5173/signup>        |
| Ask the Match            | <http://localhost:5173/ask>           |
| API                      | <http://localhost:4000/api>           |
| API health check         | <http://localhost:4000/api/health>    |
| Live updates (WebSocket) | `ws://localhost:4000/ws?matchId=demo` |

## 10. Verify that everything works

### 10.1 The API's health

In a third PowerShell window:

```powershell
Invoke-RestMethod http://localhost:4000/api/health
```

It prints `status` `ok`. The same with curl (in PowerShell, type `curl.exe`, because plain `curl` means something else there):

```powershell
curl.exe http://localhost:4000/api/health
```

which prints `{"status":"ok"}`.

The demo match is in the database:

```powershell
Invoke-RestMethod http://localhost:4000/api/matches/demo | Select-Object id, status, competition, venue
```

It shows `demo`, its status (`scheduled` until its first ball is bowled, then `live`), the competition and the venue.

### 10.2 The web app

Open <http://localhost:5173> in your browser. The footer shows **API online** once the web app reaches the API. **API offline** means the API is not running or cannot be reached (see 11).

### 10.3 The demo match and its live connection

The demo match does not play until an administrator starts it. There is no built-in administrator account: you make your own.

1. Sign up at <http://localhost:5173/signup> with an email address and password of your choice.
2. Make that account an administrator, in a free PowerShell window, from the project folder. Use the email you signed up with:

   ```powershell
   npm run user:set-role -- <your-email> admin
   ```

   It prints `<your-email> now has the role "admin".` No new login is needed. (This command builds the API first. A running `npm run dev:backend` may restart for a moment; that is normal.)

3. Open <http://localhost:5173/matches/demo> and choose **Start simulation**.

A ball is now bowled every 2.5 seconds. Watch the scorecard and the commentary change **without reloading the page**: that is the live WebSocket connection at work. The page's live-updates status reads **Connected** (it reads "Reconnecting, scores may be delayed" when the connection is lost).

To see the WebSocket itself in the browser: press F12 → **Network** → filter **WS** → reload the page. A request to `/ws/` appears with status **101** (Switching Protocols), and its **Messages** tab fills with balls as they are bowled.

You can also follow the match from PowerShell, with no browser. This prints the first part of each message for 10 seconds:

```powershell
node -e "const ws = new WebSocket('ws://localhost:4000/ws?matchId=demo'); ws.onmessage = (e) => console.log(String(e.data).slice(0, 100)); setTimeout(() => process.exit(0), 10000)"
```

Each line starts like `{"type":"ball","seq":…,"matchId":"demo",…`: first the balls already bowled, if any, then each new one as it is bowled. Nothing is printed while the match is paused and has no balls yet.

The match runs on the server, with or without a browser open, and it starts again when it ends. Choose **Pause simulation** to stop it. While it runs, it adds about 34,500 rows a day to the database.

### 10.4 Optional checks

- **Predictions**: <http://localhost:5173/predictions>. An administrator cannot predict, so use a second account in a private window.
- **Ask the Match**: <http://localhost:5173/ask>, signed in. "Who is the top scorer?" is answered from the scorecard even without a Groq key.
- **Fan chat**: on the match page, choose **Fan chat**. Posting needs a Groq key (see 7.3).

## 11. Troubleshooting

The API checks `backend\.env` when it starts and stops with a message that names each variable at fault, as in `Invalid environment configuration (see backend/.env.example):` followed by one line per problem.

### PowerShell blocks npm

| Message                                                                       | Fix                                                                                                                                                                             |
| ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm.ps1 cannot be loaded because running scripts is disabled on this system` | Allow scripts for your user once: `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`, answer `Y`, and open a new window. Or type `npm.cmd` instead of `npm` in every command |
| `'node' / 'npm' / 'psql' is not recognized`                                   | Open a new PowerShell window after installing. For `psql`, add PostgreSQL's `bin` folder to PATH (step 3)                                                                       |

### PostgreSQL connection errors

| Message                                                               | Cause and fix                                                                                                                                                                                                  |
| --------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `connect ECONNREFUSED ::1:5432` or `127.0.0.1:5432`                   | PostgreSQL is not running, or listens on another port. Check `Get-Service postgresql*`; start it from an **administrator** PowerShell with `Start-Service postgresql-x64-19`. Check the port in `DATABASE_URL` |
| `password authentication failed for user "krikbuzz"`                  | Wrong password in `DATABASE_URL`, or special characters that are not percent-encoded (7.2). To set a new one: `psql -U postgres -h localhost`, then `\password krikbuzz`                                       |
| `database "krikbuzz_live" does not exist`                             | Create it (6.1)                                                                                                                                                                                                |
| `role "krikbuzz" does not exist`                                      | Create the user (6.1)                                                                                                                                                                                          |
| `The server does not support SSL connections`                         | Set `DATABASE_SSL=false` for a local database (6.3)                                                                                                                                                            |
| `DATABASE_URL: must be a PostgreSQL connection string`                | `backend\.env` is missing, not saved, or the value is malformed. It must start with `postgresql://`                                                                                                            |
| `The database is older than this version. Run: npm run migration:run` | The tables are missing or out of date: stop the API, run `npm run migration:run`, start it again                                                                                                               |

### Migration permission errors

| Message                                                 | Fix                                                                                                                                                                                                         |
| ------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `permission denied for schema public`                   | `krikbuzz` does not own the database. As `postgres`: `ALTER DATABASE krikbuzz_live OWNER TO krikbuzz;` then run the migrations again                                                                        |
| `must be owner of …` or `permission denied for table …` | The tables were created by another user, for example by running migrations as `postgres`. Use `krikbuzz` in `DATABASE_URL`. On a database with no data you care about yet, drop it and start again from 6.1 |

### Environment configuration errors

| Message                                                       | Fix                                                                                                                    |
| ------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `JWT_SECRET: is required` or `must be at least 32 characters` | Generate a key with the command in 7.2 and paste it after `JWT_SECRET=`                                                |
| `CORS_ORIGINS: must be bare origins …`                        | Use `http://localhost:5173`: no path and no trailing `/`                                                               |
| `GROQ_API_KEY` is reported as invalid                         | The key must be one piece of text without spaces. Copy it again from the Groq console, or leave the line commented out |
| A change in `backend\.env` has no effect                      | The API reads it only at start. Stop it with Ctrl+C and run `npm run dev:backend` again                                |

### Port conflicts

| Message                                             | Fix                                                                                                                                                                                                                                                                                                                                                              |
| --------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `listen EADDRINUSE: address already in use :::4000` | Something already uses port 4000, often an API you started earlier. Find it with `Get-NetTCPConnection -LocalPort 4000 -State Listen \| Select-Object OwningProcess`, look at it with `Get-Process -Id <number>`, and close that window if it is yours. Or set another `PORT` in `backend\.env` and the same port in `API_PROXY_TARGET` in `frontend\.env` (7.4) |
| `Port 5173 is already in use`                       | The web app always uses port 5173. Find and close what holds it, in the same way with `-LocalPort 5173`                                                                                                                                                                                                                                                          |
| PostgreSQL installed on port 5433 or another port   | Another PostgreSQL already uses 5432. Use the new port in `DATABASE_URL`                                                                                                                                                                                                                                                                                         |

### Missing dependencies

| Message                                                                        | Fix                                                                                                                    |
| ------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------- |
| `npm error code EBADENGINE` or `Unsupported engine`                            | The Node.js version is not supported (section 1). Install Node.js 22 LTS, open a new window, and run `npm ci` again    |
| `Cannot find module '@krikbuzz/shared'` or errors about `packages/shared/dist` | Run `npm ci`, then `npm run build:shared`, from the project root. Always start the apps with the root scripts (step 9) |
| `Cannot find module …` for anything else                                       | Run `npm ci` again from the project root, not from a subfolder                                                         |
| `argon2` fails to install, mentioning `node-gyp`, Python or Visual Studio      | The PC is not x64 (section 1), or Node.js is a 32-bit or ARM build. Install the x64 Node.js                            |

### AI unavailable, or the Groq quota used up

None of this stops the match: balls are bowled, stored and sent live whether or not the AI works.

| What you see                                                                         | Why, and what to do                                                                                                                                                                                                                    |
| ------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| "Not available for this ball." under every delivery                                  | No `GROQ_API_KEY`, `AI_COMMENTARY=off`, or Groq refused the request. Add a key (7.3) and restart the API                                                                                                                               |
| "Being written…" for a while, then "Not available for this ball."                    | Groq's quota is used up for now. The app waits for it to refill and gives up on balls it cannot write in time. On the free plan, set `AI_COMMENTARY_MIN_INTERVAL_MS=12000`, or `AI_COMMENTARY=off` to save the quota for Ask the Match |
| Ask the Match: "The match assistant can’t answer that right now. Try again shortly." | The question needs the AI model, and there is no key, or its quota is used up, or Groq is slow. Questions about the score, rates, leaders and who is winning are still answered from the data                                          |
| Fan chat refuses every message                                                       | Chat messages are checked by Groq before anyone sees them. Without a key, or while Groq cannot be reached, nothing is posted                                                                                                           |
| "No AI summary is available for this innings."                                       | No key, `AI_SUMMARIES=off`, or the summary model's quota is reserved for Ask the Match (`AI_SUMMARY_RESERVED_REQUESTS`)                                                                                                                |
| API log: `GROQ_API_KEY is not set, so …`                                             | Expected without a key                                                                                                                                                                                                                 |

Groq's limits and usage are shown in the Groq console. More detail is in [docs/ai.md](docs/ai.md) and [docs/chat.md](docs/chat.md).

## 12. Stop and restart

**Stop the app:** click into each PowerShell window that runs it and press **Ctrl+C**. If it asks `Terminate batch job (Y/N)?`, type `Y` and press Enter. With `npm run dev`, one Ctrl+C stops both.

**Start it again:** in two windows, from the project folder, as in step 9:

```powershell
npm run dev:backend
```

```powershell
npm run dev:frontend
```

You do not need to run `npm ci` or the migrations again unless you received a newer copy of the project. Then run `npm ci` and `npm run migration:run` before starting.

**The demo match** remembers whether it was running. If you did not pause it, it carries on as soon as the API starts again. Choose **Pause simulation** on the match page when you are done.

**PostgreSQL** runs as a Windows service and starts with Windows; you can leave it running. To stop or start it by hand, use an **administrator** PowerShell (right-click PowerShell → **Run as administrator**):

```powershell
Get-Service postgresql*
Stop-Service postgresql-x64-19
Start-Service postgresql-x64-19
```

Use the service name that `Get-Service` shows. Stop the app before you stop PostgreSQL. If PostgreSQL runs in Docker instead (6.4): `docker compose -f docker/docker-compose.yml stop` to stop it, and `docker compose -f docker/docker-compose.yml up -d --wait` to start it again. Your data stays in both cases.

## More documentation

- [README.md](README.md): features, the API and every command.
- [docs/database.md](docs/database.md): the database, migrations and cleaning up old balls.
- [docs/ai.md](docs/ai.md) and [docs/chat.md](docs/chat.md): the AI features and the fan chat.
- [docs/testing.md](docs/testing.md): running the automated tests, which need `TEST_DATABASE_URL` and, for the browser tests, `npx -w @krikbuzz/frontend playwright install chromium`.
