---
canonical: true
topic: wiki-hosting
status: live
last_verified: 2027-01-01
owners: [henry, claude]
---

# Wiki Hosting — served from Noēsis at `/wiki/`

> The wiki ships as a static container behind the Noēsis reverse proxy, linked from the app's top menu. Edit markdown → rebuild image → it's live at `${DOMAIN}/wiki/`.

## 🗺️ At a glance

```mermaid
flowchart LR
  U[Browser] -->|/wiki/| NX[nginx noesiis proxy]
  U -->|top menu &quot;Wiki&quot; link| NX
  NX -->|location /wiki/| WK[wiki container<br/>noesis-wiki :80]
  NX -->|/| DASH[dashboard]
  NX -->|/docs/| GD[guide]
  subgraph build[Dockerfile.wiki build stage]
    MD[wiki/*.md] -->|mkdocs build| ST[site/ static HTML]
  end
  ST --> WK
```

## How it works

| Piece | File |
|-------|------|
| Container (multi-stage: `mkdocs build` → nginx) | [`docker/Dockerfile.wiki`](https://github.com/) `docker/Dockerfile.wiki` |
| Static server config (serves `/wiki/`, healthz, caching) | `docker/nginx.wiki.conf` |
| Reverse-proxy route (`upstream noesis_wiki` + `location /wiki/`) | `docker/nginx.noesiis.conf.template` |
| Service definition (AWS / nginx topology) | `docker-compose.aws.yml` → `wiki` service |
| Service definition (prod / Traefik topology) | `docker-compose.prod.yml` → `wiki` (PathPrefix `/wiki`, priority 50) |
| Theme (Noesis system design, D-UI-02) | `mkdocs.yml`, `wiki/assets/noesis.css`, `wiki/.theme/main.html` (MkDocs does not serve dot folders) |
| Top-menu link | `dashboard/src/app/LandingView.tsx` → `<a href="/wiki/">Wiki</a>` |

## Updating the live wiki

1. Edit markdown under `wiki/` (follow [PROTOCOL](../PROTOCOL.md)).
2. Rebuild + redeploy the `wiki` container (deploy is **operator-initiated**, never automatic — see deploy guardrail).
3. The static site is regenerated from markdown at image build time; no hand-edited HTML.

> ⚠️ **nginx must be force-recreated after any redeploy.** `docker compose up -d --build wiki` gives the `wiki` container a new IP, but `noesis-nginx` caches upstream IPs at startup and only re-renders its template at startup. Without restarting nginx you get `502` on `/wiki/`. Always follow a wiki (or any upstream) redeploy with:
> ```bash
> docker compose -f docker-compose.yml -f docker-compose.aws.yml --env-file .env up -d --force-recreate nginx
> ```
> Then verify `curl -H "Host: noesiis.com" http://localhost:8088/wiki/` → 200.

## Local preview (no Docker)

```bash
scripts/wiki.sh serve      # http://localhost:8000
```

Subpath serving verified: pages + relative assets resolve correctly under `/wiki/`.

## 🔗 Related

[PROTOCOL](../PROTOCOL.md) · [implementation index](index.md)
