# PizzaHub Server

Express.js + MongoDB API for the PizzaHub platform.

## Quick start

```bash
npm install
cp .env.example .env   # then fill in your values
npm run dev            # development (node --watch)
npm start              # production
```

Default URL: `http://localhost:5000` — health check at `GET /` or `GET /health`.

**Full request/response reference: [`docs/API.md`](docs/API.md)** — envelope,
auth, every menu/order endpoint, validation rules, plan limits and errors.

## Environment variables

See `.env.example`. Required: `MONGODB_URL`. Optional: `PORT`, `CLIENT_URL`,
`NODE_ENV`, `IMGBB_API_KEY` (menu image uploads — without it
`POST /api/v1/menu/:id/images` answers `503`).

## Project structure

```
index.js                  # entry: env validation -> DB connect -> listen -> shutdown
src/
├── app.js                # Express app assembly (middleware + routes + error handling)
├── config/
│   ├── env.js            # env loading, defaults, validation
│   └── db.js             # MongoClient singleton, connect/disconnect/getDb
├── controllers/          # request handlers (health, auth, menu, orders)
├── middleware/           # cors, notFound, errorHandler, auth (JWT + roles), upload
├── routes/               # central route registry + feature routers
├── services/             # imgbb (image hosting client)
└── utils/                # apiResponse (envelope), menu (shared rules), redact
scripts/                  # seed-menu, backfill-menu-status
docs/API.md               # endpoint request/response documentation
```

## API response envelope

```json
{ "success": true,  "data": { } }
{ "success": false, "message": "…", "errors": { } }
```
