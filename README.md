# backend-NodeSQL

## Eventpro Home results receiver

The webhook receiver is mounted in the existing Express server and uses the existing NodeSql MySQL connection (`DB_*`). It stores program results and team leaderboards in separate tables in that same database. No new database or server process is required.

### Endpoint paths

Configure the primary project with these URLs on the NodeSql Hostinger HTTPS host:

```text
POST https://brilliant-powderblue-gazelle-79.hostingersite.com/program-result.php
POST https://brilliant-powderblue-gazelle-79.hostingersite.com/team-leaderboard.php
GET  https://brilliant-powderblue-gazelle-79.hostingersite.com/snapshots.php?type=program-result&entity=32
GET  https://brilliant-powderblue-gazelle-79.hostingersite.com/snapshots.php?type=program-result
GET  https://brilliant-powderblue-gazelle-79.hostingersite.com/snapshots.php?type=team-leaderboard&entity=junior
GET  https://brilliant-powderblue-gazelle-79.hostingersite.com/snapshots.php?type=team-leaderboard&entity=all
```

The route paths are exact; no `/api` prefix is used.

### Database setup

Apply the schema to the existing database configured by `DB_NAME`:

```sh
mysql -h "$DB_HOST" -u "$DB_USER" -p "$DB_NAME" < migrations/2026-12-04-published-results.sql
```

This creates `program_result_snapshots` and `team_leaderboard_snapshots`. Both tables have a unique key per source and program/category. They store event ID, numeric version, full JSON snapshot, and update timestamp.

### Webhook configuration

The receiver allows the source value `eventpro-home`. Set the webhook secret on the existing NodeSql server. The database continues to use the existing `DB_*` settings. Keep the webhook secret in the hosting environment/secret manager, never in source control or a public directory:

```text
RESULTS_WEBHOOK_SECRET=<random secret of at least 32 characters>
```

Generate a secret locally with `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`, then configure that same value in the primary sender's secret store. Never log or commit it. The primary sender signs `timestamp + "." + exact_raw_request_body` with HMAC-SHA256 and sends the Unix timestamp and hexadecimal digest in `X-Webhook-Timestamp` and `X-Webhook-Signature`. Timestamps outside the five-minute window, invalid signatures, and payloads over 1 MB are rejected.

### Payload and delivery behavior

The program endpoint accepts `type: "program-result"`; the leaderboard endpoint accepts `type: "team-leaderboard"`. Both validate the envelope and snapshot fields, accept the `eventpro-home` source, and store the complete `data` object. Program snapshots are keyed by `(source, program_id)` in `program_result_snapshots`; leaderboard snapshots are keyed by `(source, category)` in `team_leaderboard_snapshots`. Program `jamiaNo` values must be strings. Supplied ranks, ties, points, Unicode, and empty arrays are preserved; results are not calculated or merged. A program-results read with no `entity` lists every row from `programs`, left-joined to its optional snapshot, regardless of program status. Programs without a result snapshot are returned with an empty `result` array.

Each write uses a MySQL transaction and locks the matching snapshot row. Versions are compared as unsigned integers; only a strictly newer version replaces the snapshot. Duplicate or stale deliveries return `{"success":true,"applied":false}`. Applied updates return `{"success":true,"applied":true}` only after commit. Storage errors return HTTP 500. Public reads use the NodeSql database and return the stored snapshot in `data`, or `data: []` before the first delivery. Successful reads include `Cache-Control: public, max-age=60`; errors are not cached.

Expected status codes: 400 malformed/invalid request, 401 bad signature or timestamp, 403 unauthorized source, 405 unsupported method, and 500 configuration or storage failure.

### Troubleshooting a 500 configuration response

`{"success":false,"error":"Webhook receiver is not configured"}` means the Node.js process does not have `RESULTS_WEBHOOK_SECRET` loaded, or its value is shorter than 32 characters. Add the shared secret to the Hostinger Node.js application's environment variables and restart that application. The accepted source is fixed to `eventpro-home`; no `RESULTS_WEBHOOK_SOURCE` variable is needed. A database connection or table error is reported separately as `Snapshot storage failed`.

Deploy with the existing `npm start` command. The receiver uses NodeSql's existing Express process, MySQL pool, and database.

## Local files

- `node_modules/` contains installed packages.
- `.env` is local configuration and must not be committed.
