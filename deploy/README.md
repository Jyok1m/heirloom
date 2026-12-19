# Deployment

`compose.yaml` describes the whole heirloom stack: `db` (PostgreSQL), `migrate` (one-shot Prisma migrations), `api`, `app` (SPA served by nginx, proxies `/api/` and `/graphql` to `api`) and `web` (static marketing site). No port is published: the reverse proxy reaches `app` and `web` by their aliases on the external proxy network.

## Compose project

One project name per environment (Komodo passes `-p <Stack name>`): without it, the `db` and `media` volumes and the internal network would be shared. The examples below use `<project>`.

## Variables

| Variable | Required | Role |
| --- | --- | --- |
| `HEIRLOOM_API_IMAGE`, `HEIRLOOM_MIGRATE_IMAGE`, `HEIRLOOM_APP_IMAGE`, `HEIRLOOM_WEB_IMAGE` | yes | Full image references: tag `sha-<commit>` (`sha-<commit>-migrate` for migrate) and `@sha256:<digest>`. |
| `PROXY_NETWORK` | yes | Name of the reverse proxy's external Docker network (one per environment). |
| `PROXY_ALIAS_PREFIX` | yes | Alias prefix on that network (`<prefix>-app.traefik.internal`, `<prefix>-web.traefik.internal`). Distinct per environment, because the proxy joins several networks and a shared alias would resolve to the wrong stack. |
| `POSTGRES_PASSWORD` | yes | Database password. It is embedded in `DATABASE_URL`: use URL-safe characters (hex). |
| `AUTH_JWT_SECRET` | yes | JWT signing secret (`openssl rand -hex 32`). |
| `FRONTEND_URL` | yes | Public URL of the app (used to build share and invitation links). |
| `POSTGRES_USER`, `POSTGRES_DB` | no | Defaults: `heirloom`, `heirloom`. |
| `MAX_UPLOAD_MB` | no | Default: `100`. |
| `AI_PROVIDER`, `AI_MODEL`, `AI_API_KEY`, `AI_BASE_URL`, `AI_REASONING_EFFORT` | no | Assistant. Defaults: `openai`, `gpt-5-mini`, empty, empty, `low`. Without `AI_API_KEY` the assistant is unavailable. |

`PUBLIC_URL` is baked into the `app` and `web` images at build time (see `.github/workflows/image.yml`). Concrete values and secrets live in the environment repository, not here.

## Networks

- `internal` (`internal: true`): `db`, `migrate`, `api`, `app`. PostgreSQL is on this network only. `app` reaches the API at `http://api:3000`.
- `${PROXY_NETWORK}` (external): `app` and `web` on port 8080 for the proxy. `api` is also attached, without an alias, for outbound access to the AI provider; the proxy has no route to it, `/api/` and `/graphql` go through `app`.

## Migration

`migrate` runs `prisma migrate deploy` and exits. `api` waits for `service_completed_successfully`, so `docker compose -p <project> up -d --wait` migrates first. To run it alone: `docker compose -p <project> run --rm migrate`.

## Data and restore

Named volumes: `db` (`/var/lib/postgresql`) and `media` (`/prod/data/media`, writable by `node`, uid 1000).

Restore the database into an empty `db` volume, with the same major version (18):

```bash
docker compose -p <project> up -d db --wait
docker compose -p <project> exec -T db sh -c 'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --clean --if-exists --no-owner' < heirloom.dump
```

Restore the media into the `media` volume, then give it back to uid 1000 (an archive extracted as root leaves root-owned files and uploads fail with `EACCES`):

```bash
docker run --rm -v <project>_media:/media -v "$PWD":/in:ro --entrypoint sh alpine:3@sha256:deacde40308b959536d03736c06b3d40e090189155a25fe244ec5c606cf9dc2e -c 'tar -xzf /in/media.tar.gz -C /media && chown -R 1000:1000 /media'
```

Check afterwards with the same per-table `count(*)` on the source and the target.

## Runtime profile

`api`, `app`, `web` and `migrate`: read-only root filesystem (tmpfs `/tmp`), `no-new-privileges`, no capability. `api` and `migrate` run as `node` (uid 1000), `app` and `web` as `nginx` (uid 101, `nginx-unprivileged`, port 8080). The API writes its GraphQL schema to `/tmp/schema.gql` through a symlink. PostgreSQL keeps only CHOWN, SETUID, SETGID, DAC_OVERRIDE and FOWNER. Memory limits: db 512M, api 768M, app 128M, web 128M, migrate 512M. Healthchecks carry no secret.
