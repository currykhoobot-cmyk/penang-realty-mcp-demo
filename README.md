# Demo Realty Penang

A fictional Penang agency catalogue, built as a sales demo for RakanSales. Buyers can browse the homes on a website, or search the same stock in plain language from ChatGPT or Claude. They sign in first. The agency then sees who searched, which homes they opened, and which viewings they asked for.

Every listing, address, agent, and buyer is invented. The brand name lives in one file so it is easy to rename.

## Demo script

Use this when you are in front of the lead. The site is already full of sample activity, and the last step drops in a fresh lead.

1. Open the listings. Filter to **Bayan Lepas**, **condo**, **for sale**, max **700000**. Three homes come back. Open **Demo Park Condo B-08-03**. Point out the price, the tenure, and the fictional agent. Say the website is still there for people who want to browse.
2. Open **Search with AI**. The MCP address is on the page, with the Claude and ChatGPT steps and three lines to read aloud.
3. In another terminal, run `npm run demo-client`. It signs in as the demo buyer, searches, opens a home, compares two, and books a viewing. Nothing about the listing changes.
4. Sign in to the **agency dashboard** as `admin@demorealty.example` with the `ADMIN_PASSWORD` you set. **Hana Yusuf** is at the top, marked new. Her search, the homes she opened, and the Saturday 11:00 viewing are on the page, next to the earlier sample buyers.

What to say at the end: the assistant cannot change a price or remove a home. The only thing a buyer can submit is a viewing request, and it is filed under their email.

Screenshots from that walkthrough are in `docs/screenshots/`.

## Run it

Node.js 22 or newer. Export the variables from `.env.example` first. Do not commit the values. The server reads `PORT` (default 8787). On Render, `PUBLIC_BASE_URL` is required.

```bash
export ADMIN_PASSWORD='…'
export DEMO_BUYER_PASSWORD='…'
export SESSION_SECRET='…'
export PUBLIC_BASE_URL='http://127.0.0.1:8787'
npm install
npm start
```

Then open [http://127.0.0.1:8787](http://127.0.0.1:8787). If the SQLite file is missing or empty, boot reseeds the 36 listings and the demo accounts. Render's free disk is ephemeral, so that happens on every fresh instance.

| Page | URL |
| --- | --- |
| Listings | http://127.0.0.1:8787 |
| One home | http://127.0.0.1:8787/properties/png-02 |
| Connect guide | http://127.0.0.1:8787/connect |
| Dashboard | http://127.0.0.1:8787/admin |

`npm run demo-client` uses the same `ADMIN_PASSWORD` and `DEMO_BUYER_PASSWORD`. It signs in through the real OAuth flow and calls `search_properties`, `get_property`, `compare_properties`, and `request_viewing`. It fails if those calls do not show on the dashboard.

`npm run reset` deletes the SQLite file. The next start reseeds the 36 listings and the demo accounts from the current environment variables.

## Accounts

Emails are fixed. Passwords are only the environment variables.

| Who | Email | Password |
| --- | --- | --- |
| Agency admin | admin@demorealty.example | `ADMIN_PASSWORD` |
| Demo buyer (the MCP test) | hana.yusuf@demorealty.example | `DEMO_BUYER_PASSWORD` |
| Sample buyers | farah.ismail@, kevin.lim@, priya.nair@ the same domain | `DEMO_BUYER_PASSWORD` |

A buyer can also register on the site. No email is sent.

## What the assistant can call

The remote MCP server is Streamable HTTP at `/mcp`. Every call requires a signed-in buyer. Results are capped at 8. There is no tool that edits a listing.

| Tool | What it does |
| --- | --- |
| `search_properties` | Area, type, sale or rent, min and max price in RM, minimum bedrooms, freehold or leasehold, and free text. |
| `get_property` | One listing, including the fictional agent. |
| `compare_properties` | Two to four homes, with the cheapest, the largest, and the lowest price per square foot called out. |
| `request_viewing` | Saves a preferred day, time, and note for that buyer. |
| `get_profile` | The signed-in buyer. The id stays the same if they connect again. |

ChatGPT and Claude discover OAuth on their own. The server publishes protected-resource metadata, authorization-server metadata, dynamic client registration, and Client ID Metadata Documents. The buyer signs in with email and password on this site, then allows the assistant to search and to request viewings. Access tokens are opaque and checked on every call. PKCE S256 is required.

Sign-in from this laptop works with `npm run demo-client`. Claude and ChatGPT call the server from their own networks, so they need the URL on public HTTPS, port 443. The connect page says this in the steps.

## Deploy

This demo does not call any paid API, so there is no key to paste in. You do need an account on the host.

### Render

`render.yaml` is a free web service in the Singapore region. Connect the GitHub repo, apply the blueprint, and set the blank environment variables. Render injects `PORT`. The process listens on `0.0.0.0` and that port.

- Build command: `npm ci`
- Start command: `npm start`
- Health check: `/healthz`

Set `PUBLIC_BASE_URL` to the service URL Render assigns, with no trailing slash, for example `https://penang-realty-mcp-demo.onrender.com`. OAuth issuer, redirects, the MCP resource, and the connect page all use that origin.

A free instance forgets the SQLite file when it restarts. The next boot sees an empty database and reseeds listings and demo accounts. Leads from the previous boot are gone, which is enough for this demo.

### Fly.io

```bash
fly launch --no-deploy
fly volumes create realty_data --size 1
```

In `fly.toml`:

```toml
[env]
  PUBLIC_BASE_URL = "https://your-app.fly.dev"
  DATABASE_PATH = "/data/realty.sqlite"

[mounts]
  source = "realty_data"
  destination = "/data"
```

Then `fly deploy`. The Dockerfile in this repo is the image.

### Docker, anywhere else

```bash
docker build -t demo-realty-penang .
docker run --rm -p 8787:8787 -e PUBLIC_BASE_URL=https://your-host.example demo-realty-penang
```

## Moving the data to Supabase later

Routes and MCP tools talk to the `Repository` interface in `src/db.ts`. They do not write SQL. The SQLite class is the only implementation. To move:

1. Create tables with the same columns as `migrate()` in `src/db.ts`: `users`, `sessions`, `oauth_clients`, `oauth_transactions`, `oauth_codes`, `oauth_tokens`, `listings`, `activity`, `viewing_requests`.
2. Implement `Repository` with the Supabase client.
3. Change `openRepository()` in `src/index.ts` to return that implementation.

Listing rows are seeded from `src/catalogue.ts`. OAuth codes and tokens are stored as SHA-256 hashes.

## Rename the agency

Edit `src/brand.ts`. The name, phone, email, and the email domain used for demo accounts and agents all come from there. Listing titles and descriptions are in `src/catalogue.ts`.

## Photos

The twelve JPEGs in `public/photos/` are Unsplash images, saved locally so the demo does not depend on Unsplash being reachable:

- photo-1600585154340-be6161a56a0c
- photo-1600596542815-ffad4c1539a9
- photo-1600607687939-ce8a6c25118c
- photo-1560448204-e02f11c3d0e2
- photo-1502672260266-1c1ef2d93688
- photo-1545324418-cc1a3fa10c00
- photo-1570129477492-45c003edd2be
- photo-1564013799919-ab600027ffc6
- photo-1493809842364-78817add7ffb
- photo-1522708323590-d24dbb6b0267
- photo-1486406146926-c627a92ad1ab
- photo-1497366216548-37526070297c

## Environment variables

| Name | Secret | Required | Purpose |
| --- | --- | --- | --- |
| `PORT` | No | Render sets it | Port the process binds. Defaults to 8787 locally. |
| `PUBLIC_BASE_URL` | No | Yes on Render | Public origin for OAuth and the connect page. No trailing slash. |
| `ADMIN_PASSWORD` | Yes | Yes | Agency admin password, read when seeding. |
| `DEMO_BUYER_PASSWORD` | Yes | Yes | Demo and sample buyer password, read when seeding. |
| `SESSION_SECRET` | Yes | Yes | Signs session and OAuth cookies, and keys stored OAuth token hashes. At least 16 characters. |
| `DATABASE_PATH` | No | No | SQLite file. Defaults to `data/realty.sqlite`. |
| `NODE_ENV` | No | No | When `production`, `PUBLIC_BASE_URL` is required. |

## Before this leaves the demo

Dynamic client registration accepts any https redirect, which is what Claude and ChatGPT need, and it is too open for real customer data. Keep the site on HTTPS and restrict who may register an OAuth client before any real buyer uses it.
