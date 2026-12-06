# BidBlitz

BidBlitz is a real-time online auction platform for agricultural produce — fruit,
vegetables, and grain. Sellers list a lot with a base price and a closing time;
buyers compete with live bids; the highest bid when the clock runs out wins.
No middlemen setting the price for you.

This is a full, working, deployable implementation: real-time bidding over
Socket.IO, transaction-safe bid validation, an automatic auction-closing
scheduler, image-based quality scoring, and category-aware bid recommendations.

## Tech stack

| Layer | Technology | Purpose |
|---|---|---|
| Frontend | React (CRA) + Socket.IO client | Responsive UI, live bid updates |
| Backend | Node.js + Express + Socket.IO | REST API, auction logic, bid validation, real-time push |
| Database | MySQL 8 (or MariaDB) | Users, products/listings, bids |

## Features

- **User authentication** — JWT-based, buyer/seller/both roles.
- **Product listings** — sellers set a base price, quantity, and an auction window.
- **Real-time bidding** — every bid is pushed instantly to everyone watching that
  auction via a Socket.IO room, no polling.
- **Bid validation** — a bid is only accepted if it's above the current highest
  bid (or base price, if it's the first bid) on an active, unexpired auction the
  bidder doesn't own. Validation runs inside a row-locked MySQL transaction, so
  two simultaneous bids on the same lot are serialized correctly.
- **Auto winner selection** — a background sweep closes any auction whose end
  time has passed, and picks the highest bidder as the winner, without anyone
  needing to be watching.
- **Concurrent auction handling** — the row lock is scoped to a single product,
  so many auctions run independently at once with no cross-auction contention.
- **Image-based quality estimation** — uploaded product photos are scored (0–100)
  from real pixel statistics (resolution, brightness, contrast/sharpness), and
  the score nudges a suggested base price. This is an explainable heuristic
  MVP, not a trained freshness classifier — see [Intelligent features](#intelligent-features-how-they-really-work) below.
- **ML-powered bid recommendations** — buyers see a suggested next bid and
  timing guidance, computed from real statistics on how similar (same-category)
  past auctions closed. Also a heuristic MVP, upgradeable to a trained model
  once there's enough auction history.

## Project structure

```
bidblitz/
├── backend/                  Node.js + Express API
│   ├── config/db.js          MySQL connection pool
│   ├── db/                   schema.sql, migrate.js, seed.js
│   ├── middleware/           auth.js (JWT), upload.js (multer)
│   ├── controllers/          route handlers (auth, products, bids, account, ml)
│   ├── routes/                Express routers
│   ├── utils/                 scheduler.js, imageQuality.js, bidRecommendation.js
│   ├── uploads/                uploaded product photos
│   ├── server.js
│   └── Dockerfile
├── frontend/                 React app
│   ├── public/                static assets (produce photos, logo)
│   ├── src/                   pages, Navbar, api.js, AuthContext
│   ├── nginx.conf             used by the production Docker image
│   └── Dockerfile
├── docker-compose.yml         one-command full stack (db + backend + frontend)
└── README.md
```

## Getting started (local, without Docker)

### Prerequisites

- Node.js v18+
- MySQL 8+ (or MariaDB 10.6+) running locally
- npm

### 1. Backend

```bash
cd backend
npm install
cp .env.example .env
# edit .env — at minimum set DB_USER / DB_PASSWORD / JWT_SECRET to match your MySQL

npm run migrate     # creates the bidblitz database and tables
npm run seed         # optional: adds two demo users and three sample auctions
npm run dev           # starts the API on http://localhost:5000 (nodemon)
```

Demo login after seeding: `asha_seller` / `ravi_buyer`, password `password123`.

### 2. Frontend

In a new terminal:

```bash
cd frontend
npm install
cp .env.example .env    # REACT_APP_API_URL defaults to http://localhost:5000
npm start                 # http://localhost:3000
```

Open http://localhost:3000, register or log in, and browse/create auctions.

> **Note:** `react-scripts`' bundled ESLint plugin has a known dependency
> conflict on Node 20/22 that can make `npm run build`/`npm start` fail with
> an unrelated-looking `jest/globals` error — nothing to do with this
> project's code. `frontend/.env.example` sets `DISABLE_ESLINT_PLUGIN=true`
> to route around it; your editor's own ESLint integration is unaffected.

## Getting started (Docker — one command)

```bash
cp backend/.env.example backend/.env   # not required for docker-compose, but handy for reference
docker compose up --build
```

This starts MySQL, the API (port 5000), and the frontend served by nginx
(port 3000). The database schema is applied automatically on first boot via
`docker-entrypoint-initdb.d`. To also load demo data:

```bash
docker compose exec backend npm run seed
```

Override defaults (DB password, JWT secret, public API URL) with a `.env`
file at the repo root — `docker-compose.yml` reads `DB_PASSWORD`,
`JWT_SECRET`, `CLIENT_ORIGIN`, and `REACT_APP_API_URL` from the environment.

## API overview

All endpoints are prefixed with `/api`. Authenticated routes expect
`Authorization: Bearer <token>`.

| Method | Path | Auth | Description |
|---|---|---|---|
| POST | `/auth/register` | — | Create an account, returns a JWT |
| POST | `/auth/login` | — | Log in, returns a JWT |
| GET | `/products` | optional | List auctions (`?status=active\|closed\|all&category=`) |
| GET | `/products/:id` | optional | Single listing with current highest bid |
| GET | `/products/:id/bids` | — | Full bid history, highest first |
| POST | `/products` | required | Create a listing (`multipart/form-data`, field `image`) |
| DELETE | `/products/:id` | required | Delete your own listing (only if it has no bids) |
| POST | `/products/:id/bids` | required | Place a bid (`{ amount }`) |
| GET | `/account/me` | required | Your profile, your listings, your bids |
| GET | `/ml/recommendation/:productId` | — | Suggested next bid + timing advice |

Real-time events (Socket.IO, connect to the API origin):
- Client emits `joinProduct` / `leaveProduct` with a product id to watch an auction.
- Server emits `newBid` (`{ productId, amount, bidderUsername, ... }`) and
  `auctionClosed` (`{ productId, winnerId, winningBid }`) to that room.

## Database design

Three tables (kept intentionally simple — auction lifecycle fields live
directly on `products` rather than a separate `auctions` table, so reads
don't need a join):

- **users** — buyer/seller accounts, `role` enum (`buyer` / `seller` / `both`).
- **products** — a listing *is* its auction: base price, quantity, start/end
  time, `status` (`active` / `closed` / `cancelled`), and `winner_id` /
  `winning_bid` once closed.
- **bids** — timestamped bids linked to a product and a bidder, indexed for
  fast "highest bid for this product" lookups.

See `backend/db/schema.sql` for the full DDL.

## Intelligent features: how they really work

Both "AI" features are real, working code — not placeholders — but they are
deliberately simple, explainable heuristics rather than trained models,
because there wasn't a labelled dataset to train on:

- **Image quality** (`backend/utils/imageQuality.js`) uses the `sharp` library
  to read actual pixel statistics from the uploaded photo (resolution, mean
  brightness, contrast) and combines them into a 0–100 score and a price
  multiplier. Swap point: replace the scoring function with a call to a
  trained CNN or vision API — the calling code (`productController.js`)
  doesn't need to change.
- **Bid recommendations** (`backend/utils/bidRecommendation.js`) computes real
  aggregate statistics — average winning increment over base price, and how
  late winning bids tend to land — from closed auctions in the same category,
  and falls back to sane defaults when there's not enough history yet. Swap
  point: replace `computeCategoryStats()` with a trained regression/time-series
  model once there's enough closed-auction volume; the response shape is
  already what the frontend expects.

## Future scope

- Dynamic pricing that reacts to demand *during* an active auction.
- Analytics dashboard for auction history, bid trends, and seller insights.
- Push notifications for outbid events and closing auctions.
- Swapping the heuristic intelligent features for models trained on real
  auction history once enough volume has been collected.
