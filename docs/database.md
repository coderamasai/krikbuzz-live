# Database setup

The API needs a PostgreSQL database. The integration tests need a second, separate one, because they revert migrations.

## Option A: PostgreSQL installed on your machine

Connect as an administrator (`psql -U postgres`) and run:

```sql
CREATE ROLE krikbuzz LOGIN;
\password krikbuzz
CREATE DATABASE krikbuzz_live OWNER krikbuzz;
CREATE DATABASE krikbuzz_live_test OWNER krikbuzz;
```

`\password` asks for the new password without saving it in your command history.

## Option B: Docker

1. Copy `docker/.env.example` to `docker/.env` and choose a password. If PostgreSQL already runs on your machine, change `POSTGRES_PORT` as well.
2. Start the database:

   ```sh
   docker compose -f docker/docker-compose.yml up -d --wait
   ```

This creates both databases. The first start sets the password, so changing it in `docker/.env` later has no effect on an existing volume.

## Connect the API

Copy `backend/.env.example` to `backend/.env` and set the connection strings:

```ini
DATABASE_URL=postgresql://krikbuzz:PASSWORD@localhost:5432/krikbuzz_live
TEST_DATABASE_URL=postgresql://krikbuzz:PASSWORD@localhost:5432/krikbuzz_live_test
```

Percent-encode special characters in the password: `@` becomes `%40`, `#` becomes `%23` and `/` becomes `%2F`.

For a hosted database, set `DATABASE_SSL=true`. The server's certificate must be signed by an authority that Node.js trusts.

Set `JWT_SECRET` in the same file, as described there. The API needs it to start; the migrations do not.

Then apply the migrations:

```sh
npm run migration:run
```

## Adding a migration

1. Create a file, from the `backend` directory:

   ```sh
   npm run migration:create -- src/database/migrations/AddChat
   ```

   For a change to the entities listed in `data-source-options.ts`, `migration:generate` with the same argument writes the SQL by comparing them with the database. Review what it produces.

2. Write both `up` and `down`.
3. Register the class in `src/database/migrations/index.ts`.
4. Run `npm run migration:run` and `npm run test:integration` from the repository root.

Do not edit a migration after it has been applied to a shared database. Add a new one.

## Old rounds of the demo match

While the simulator runs, it adds about 34,500 balls a day, and none are removed automatically. This statement deletes the balls of the finished rounds, except for the latest one, whose result is still shown. It is safe while the simulator is running:

```sql
DELETE FROM balls
USING innings, matches
WHERE innings.id = balls.innings_id
  AND matches.id = innings.match_id
  AND matches.id = 'demo'
  AND innings.round < matches.round - 1;
```

The innings stay, with their totals, because predictions refer to them. So everybody keeps their points. Sequence numbers keep rising from where they are, but the ball history no longer reaches back to the first ball. A live connection that asks for deleted balls gets those that are left.

## Troubleshooting

| Message                                                       | Cause                                                                                    |
| ------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `DATABASE_URL: must be a PostgreSQL connection string`        | `backend/.env` is missing, or the value is malformed                                     |
| `JWT_SECRET: must be at least 32 characters`                  | `JWT_SECRET` is empty or too short in `backend/.env`                                     |
| `The database is older than this version`                     | Run `npm run migration:run`                                                              |
| `password authentication failed`                              | Wrong password, or special characters that are not percent-encoded                       |
| `ECONNREFUSED`                                                | PostgreSQL is not running, or the port is wrong                                          |
| `TEST_DATABASE_URL must name a database that ends in "_test"` | The integration and end-to-end tests refuse to run on a database that may hold real data |
