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

## Environment variables

See `.env.example`. Required: `MONGODB_URL`. Optional: `PORT`, `CLIENT_URL`, `NODE_ENV`.

## Project structure

```
index.js                  # entry: env validation -> DB connect -> listen -> shutdown
src/
├── app.js                # Express app assembly (middleware + routes + error handling)
├── config/
│   ├── env.js            # env loading, defaults, validation
│   └── db.js             # MongoClient singleton, connect/disconnect/getDb
├── controllers/          # request handlers (health, …)
├── middleware/           # cors, notFound, errorHandler
├── routes/               # central route registry (mount new features here)
└── utils/                # apiResponse (envelope), redact (log scrubbing)
```

## API response envelope

```json
{ "success": true,  "data": { } }
{ "success": false, "message": "…", "errors": { } }
```
