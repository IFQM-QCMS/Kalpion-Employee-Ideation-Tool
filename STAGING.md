# Kalpion staging

**URL:** https://kalpion-staging.ifqm.org.in (it shows an orange "STAGING" ribbon on every screen)

**Purpose:** test every change on a copy of the platform before it reaches real users.

## Release path

```
your branch ──► staging ──(tests + deploy, automatic)──► kalpion-staging.ifqm.org.in
                                                              │  check it works
staging ──► merge into main ──(tests + deploy, automatic)──► kalpion.ifqm.org.in
```

1. Commit your change and push it to the `staging` branch (or open a PR into `staging` and merge it).
2. GitHub Actions ("Deploy to Staging") runs the full test suite. If the tests pass, it deploys to staging. Nothing is deployed if they fail.
3. Test the change on https://kalpion-staging.ifqm.org.in.
4. When it works, merge `staging` into `main` (a PR from `staging` to `main`). That runs CI again and deploys to production.

**Never push untested work straight to `main`.** Pushing to `main` goes live immediately.

## How staging is built

| | Production | Staging |
|---|---|---|
| Server | kalpion-prod (191.215.54.102) | the same server, separate containers |
| Folder | `/opt/ifqm-kalpion` | `/opt/kalpion-staging` |
| Containers | `kalpion-api`, `kalpion-web`, `kalpion-db` | `kalpion-stg-api`, `kalpion-stg-web`, `kalpion-stg-db` |
| Compose file | `docker-compose.yml` | `docker-compose.staging.yml` (project `kalpion-staging`) |
| Database | live data | its own copy of live data, taken when staging was set up |
| Deployed from | `main` (`deploy.yml`) | `staging` (`staging.yml`) |
| Gateway | `kalpion-edge` (`/opt/kalpion-edge/conf.d/kalpion.conf`) | the same gateway, `conf.d/kalpion-staging.conf`, with a no-index header |

Staging's `backend/.env` has its own JWT secret and database password. It also has two safety switches. The staging deploy refuses to run without them:

- `OUTBOUND_MAIL_ALLOW`: only these addresses receive email. Mail to anyone else is logged, not sent.
- `OUTBOUND_SMS_SUPPRESS=1`: no text message is sent. Each message, one-time codes included, is written to the staging API log:
  `docker logs kalpion-stg-api 2>&1 | grep SMS:suppressed`

Payment keys were removed from staging's copy of the data, so staging cannot take real payments.

## Refreshing staging's data from live

Run this on the server as root. It replaces everything in staging's database and uploads:

```
/usr/local/bin/kalpion-staging-refresh.sh
```
