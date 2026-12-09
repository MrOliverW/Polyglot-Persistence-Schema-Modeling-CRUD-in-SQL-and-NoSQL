# Pocket Guide — Polyglot Persistence CRUD (`week05-database-crud`)

A Node.js / Express backend demonstrating **polyglot persistence** for a location-based tour and GPS-triggered media service (**Pocket Guide**). The service pairs a normalized **PostgreSQL** schema (`tour_routes` and `trigger_stops`) with an embedded **MongoDB** document model (`route_guides`) running in Docker containers.

## Architecture & Data Modeling

* **PostgreSQL (Relational / 3NF — `tour_routes` & `trigger_stops`)**
  * Separates parent routes (`tour_routes`) from ordered child GPS stops (`trigger_stops`) linked by a foreign key (`route_id`) with cascading deletion (`ON DELETE CASCADE`) and coordinate/route indexing.
  * Wraps multi-step route + initial stop creation in atomic transactions (`BEGIN` / `COMMIT` / `ROLLBACK`) and enforces referential integrity so orphan stops with invalid `route_id` values are rejected (`23503`).
  * Uses `json_agg` joins when reading routes alongside their ordered stops.
* **MongoDB (Document / Embedded Array — `route_guides`)**
  * Stores a route and its ordered `stops` array inside a single `route_guides` document so a mobile client can retrieve an entire route and all geofence stop payloads (`stopId`, `stopOrder`, `radiusMeters`, `mediaUrl`, `mediaType`) in one query without joins.
  * Uses atomic array updates (`$push` to append stops and positional `$set` on `stops.$` to update a specific stop's `title` or `radiusMeters`).

## Project Structure

* `docker-compose.yml` — Defines the `postgres:16-alpine` and `mongo:7` containers and named volumes (`pgdata`, `mongodata`).
* `sql/schema.sql` — Relational DDL (`pgcrypto`, `tour_routes`, `trigger_stops`, and indexes).
* `src/db.js` — Loads `.env` via Node's built-in `process.loadEnvFile('.env')` and exports `pgPool` (`pg`) and `getMongoDb()` (`mongodb`).
* `src/server.js` — Express REST API exposing `/health`, `/api/sql/*`, and `/api/nosql/*` endpoints.
* `run-qa.mjs` — End-to-end QA script exercising all SQL and NoSQL CRUD paths, foreign-key enforcement, and automatic test record cleanup.
* `.gitignore` — Excludes `.env` and `node_modules` from version control.

## Environment & Setup (Port 5434)

Because local PostgreSQL services on Windows can occupy ports `5432` and `5433`, Docker PostgreSQL is mapped to host port **`5434`** (`"5434:5432"`), while MongoDB runs on **`27017`** and the Express API listens on **`3000`**.

1. **Install dependencies:**
   ```powershell
   npm install
   ```

2. **Configure `.env`:**
   ```env
   PORT=3000
   DATABASE_URL=postgres://postgres:postgres@localhost:5434/pocket_guide
   MONGO_URL=mongodb://localhost:27017
   MONGO_DB_NAME=pocket_guide
   ```

3. **Start containers and apply the schema:**
   ```powershell
   docker compose up -d
   Get-Content .\sql\schema.sql -Raw | docker compose exec -T postgres psql -U postgres -d pocket_guide
   ```
   *(If the tables already exist in the persistent volume, PostgreSQL reporting that the relations already exist is expected.)*

4. **Start the API server:**
   ```powershell
   node src/server.js
   ```

5. **Run the QA suite (in a second terminal):**
   ```powershell
   node run-qa.mjs
   ```

## API Endpoints

### Health
* `GET /health` — Returns `200 { "status": "ok" }` to verify the HTTP server is up independently of database connections.

### PostgreSQL (`/api/sql`)
* `POST /api/sql/routes` — Creates a route and optional `initialStop` inside a transaction (`201`).
* `GET /api/sql/routes` — Lists all routes with aggregated stops.
* `GET /api/sql/routes/:id` — Fetches a single route by UUID with its ordered stops (`404` if not found).
* `PATCH /api/sql/routes/:id` — Updates route `title` and refreshes `updated_at`.
* `DELETE /api/sql/routes/:id` — Deletes a route and cascades to child rows in `trigger_stops`.
* `POST /api/sql/stops` — Inserts a stop for an existing `route_id` (`201`), or returns `400` if the foreign-key constraint fails.

### MongoDB (`/api/nosql`)
* `POST /api/nosql/routes` — Inserts an embedded `route_guides` document with a `stops` array (`201`).
* `GET /api/nosql/routes` — Lists all `route_guides` documents in a single query.
* `GET /api/nosql/routes/:id` — Fetches a single document by MongoDB `ObjectId` (`400` on invalid ID, `404` if missing).
* `POST /api/nosql/routes/:id/stops` — Appends a stop object to `stops` via `$push`.
* `PATCH /api/nosql/routes/:id/stops/:stopId` — Atomically updates `title` or `radiusMeters` on the matching embedded stop.
* `DELETE /api/nosql/routes/:id` — Deletes a `route_guides` document by ID.

## QA & Troubleshooting Notes

* **Port & credential isolation:** Earlier `28P01` authentication errors occurred because local PostgreSQL services occupied ports `5432` and `5433` and an existing Docker volume held prior credentials. Moving Docker PostgreSQL to host port `5434`, aligning `.env` and container credentials in place without wiping existing data, and loading `.env` via Node's native `process.loadEnvFile('.env')` in `src/db.js` resolved the connection path.
* **End-to-end verification:** `run-qa.mjs` tests `/health` (`200`), PostgreSQL route/stop creation, read, `PATCH`, foreign-key rejection (`23503`), and `DELETE` cascade (verified by direct query confirming both parent route and child stop removal), as well as MongoDB document creation, embedded stop `$push`, positional `PATCH`, and `DELETE`, cleaning up its unique test records automatically.
* **Dependencies & Git:** Unused `dotenv` was removed in favor of Node's built-in env loader (`npm ls --depth=0` verified). Note that this workspace is not initialized as a Git repository (`git init` can be run if you plan to push it).