# ✈️ SkyReserve
 
[![Backend CI](https://github.com/MADHUMITHA-TV/skyreserve/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/MADHUMITHA-TV/skyreserve/actions/workflows/ci.yml)
 
SkyReserve is a full-stack airline reservation and management system. Users can search flights, select seats in real time, and book tickets with idempotent payments, or use a conversational AI booking agent. Admins manage airlines, aircraft, airports, and flights through a dedicated dashboard.
 
**🔗 Live Demo:** [skyreserve.vercel.app](https://skyreserve.vercel.app)
**📄 API Docs (Swagger):** [skyreserve-backend.onrender.com/api-docs](https://skyreserve-backend.onrender.com/api-docs)
 
> **Note:** The whole stack runs on free tiers. The backend is hosted on Render's free tier, which spins down after 15 minutes of inactivity, so the first request may take 30–60 seconds to wake it up. The AI agent uses Gemini's free tier, which has a small daily request quota, so it may stop responding when that quota is used up.
 
To try it, create an account on the Register page. An admin account is created by the seed script (see [Getting Started](#getting-started-local-setup)); there are no shared demo credentials.
 
---
 
## Screenshots
 
| | |
|---|---|
| Home | Flight Search |
| ![Home](docs/screenshots/home.png) | ![FlightSearch](docs/screenshots/flight.png) |
 
| Seat Selection | Payment |
|---|---|
| ![Seat Selection](docs/screenshots/seat.png) | ![Payment](docs/screenshots/payment.png) |
 
| My Bookings | Admin — Users |
|---|---|
| ![My Bookings](docs/screenshots/booking.png) | ![Admin Users](docs/screenshots/Admin_user.png) |
 
| Admin — Flights | Admin — Airports |
|---|---|
| ![Admin Flights](docs/screenshots/Admin_flight.png) | ![Admin Airports](docs/screenshots/Admin_airport.png) |
 
| Admin — Airlines | Admin — Aircraft |
|---|---|
| ![Admin Airlines](docs/screenshots/Admin_airline.png) | ![Admin Aircraft](docs/screenshots/Admin_aircraft.png) |
 
---
 
## Highlights
 
This isn't just a CRUD app. A few pieces were built specifically to handle real-world booking-system problems:
 
- **Distributed seat locking with Redis**: when a user selects a seat, a short-lived lock (`SET NX EX` + a Lua script for safe token-based release) prevents two people from booking the same seat at once. Locks are also tied to the user's Socket.IO connection, so if their browser tab closes or the connection drops, the seat is released automatically and other users see it become available in real time. This disconnect behavior is covered by an automated test.
- **Idempotent payments**: every checkout generates a unique idempotency key, sent as a header and enforced by a unique DB constraint, so retried or duplicate payment requests (for example from a flaky network) cannot create two charges for the same booking.
- **Atomic booking transactions**: booking creation, passenger records, and seat status updates all happen inside a single Prisma transaction, so a failure partway through can't leave the database in an inconsistent state. Seat and payment state changes use atomic conditional updates, so simultaneous requests cannot both win.
- **JWT access + refresh token flow**: short-lived (15 min) access tokens paired with a 7-day refresh token delivered via an httpOnly cookie, with a single-flight refresh queue on the frontend so concurrent 401s don't trigger multiple refresh requests.
- **AI booking agent with a confirmation gate**: a Gemini tool-calling agent (9 tools) searches flights, checks seats, locks seats and creates bookings through the existing service layer. Payment and cancellation are behind an explicit confirmation step, so the model can't charge or cancel on its own.
- **RAG policy assistant**: a support chatbot answers baggage, cancellation and refund questions from the airline's policy documents, using local embeddings (`all-MiniLM-L6-v2`) so retrieval costs no API quota.
 
## Architecture: three databases, each with one job
 
| Store | Used for | Why |
|---|---|---|
| **MySQL** via Prisma 6 (TiDB Cloud Starter in production) | Users, flights, seats, bookings, payments | Transactional data that needs constraints and transactions |
| **Redis** (Upstash in production) | Seat locks | Fast, expiring, atomic locks |
| **MongoDB** via Mongoose (Atlas M0 in production) | Agent audit logs only | Schema-flexible, write-heavy logs with a TTL index (30 days) for automatic expiry |
 
### Agent audit logging
 
Every tool call the booking agent makes is recorded (tool name, input, output, status, duration). Passenger details are redacted before storage (`firstName`, `lastName`, `gender` and `age` are stored as `[REDACTED]`). Storage is selected with `AUDIT_STORAGE=mysql|mongo`. Writes are fire-and-forget, so a slow or unavailable log store cannot block the agent.
 
An admin-only endpoint summarises the logs with a MongoDB aggregation pipeline using `$group` and `$percentile`:
 
```
GET /api/v1/admin/agent/tool-stats?hours=24     (Authorization: Bearer <admin token>)
```
 
Real output from the live deployment (a small sample: 3 tool calls):
 
```json
{
  "hours": 24,
  "tools": [
    { "toolName": "resolve_airport", "calls": 2, "failures": 0, "failureRate": 0, "avgLatencyMs": 57.5, "p95LatencyMs": 102 },
    { "toolName": "search_flights",  "calls": 1, "failures": 0, "failureRate": 0, "avgLatencyMs": 91,   "p95LatencyMs": 91 }
  ]
}
```
 
With so few calls, p95 is only indicative. The `$percentile` accumulator ran natively on MongoDB Atlas 8.0.39.
 
## Testing and CI
 
- **Jest + Supertest**: 13 test suites, 47 tests, all passing.
- **Coverage** (from a recent CI run): 61.59% statements, 45.68% branches, 40.15% functions, 62.06% lines, up from a 49.29% statement baseline. These move by a fraction of a percent between runs because the concurrency tests depend on timing. Coverage thresholds are enforced (floor: 55% statements, 40% branches, 33% functions, 55% lines), so CI fails if coverage drops below it.
- **GitHub Actions CI** runs the full suite against real MySQL and Redis service containers on every push and pull request, prints a coverage summary and uploads the coverage report as an artifact. Recent runs took about 1m 17s to 1m 44s. CI was also checked to go red on a deliberately failing test.
- **Test safety**: the test setup refuses to run unless the database name ends in `_test`, uses a separate Redis database, and replaces the Gemini API and the audit logger with fakes where needed, so tests never touch dev data or spend API quota.
- **Real-time behavior** is tested with a real Socket.IO server and real clients, not mocks.
 
### Real bugs found (and fixed)
 
- **Double booking:** 7 simultaneous requests for one seat all returned 201. Fixed with an atomic conditional update, so only one request wins and the rest get 409.
- **Payment idempotency race:** simultaneous requests with the same key caused 500 errors. Fixed by treating a unique-constraint failure as "already created" and returning the existing payment.
- **Double payment:** 5 simultaneous pay requests all returned 200. Fixed with an atomic claim of the payment status.
- **Idempotency edge case caught by CI:** a late request with the same key got 409 instead of the existing payment. It failed CI twice on the old code (once on `main`, once on a pull request), and the 12 CI runs after the fix all passed. This is a timing-dependent concurrency bug, so a streak of green runs is evidence, not proof.
- **Audit writes blocked the agent** (found while testing the MongoDB failure case): each tool call waited about 2 s for the log write. Fixed with fire-and-forget logging. An agent call measured 17.6 s before, 10.2 s with MongoDB up and 7.5 s with MongoDB stopped.
- **Linux vs Windows migration bug:** a lowercase table name that worked on Windows but failed on Linux, found by CI.
- **Seat locks not released on disconnect** (found by reading the code, then covered by a test): the release function existed but the socket disconnect handler never called it. It now frees the seat and broadcasts `seat:released`. The new test fails without the fix (it times out waiting for the event) and passes with it.
 
## Evidence
 
Screenshots from real runs (the numbers above come from these):
 
**Continuous integration**
 
| Green CI run (status, duration, coverage artifact) | CI goes red on a deliberately failing test |
|---|---|
| ![Green CI run](docs/screenshots/ci-green-run.png) | ![Red CI proof](docs/screenshots/ci-red-run.png) |
 
**MongoDB Atlas audit logging**
 
| Atlas cluster (MongoDB 8.0.39, free tier) | Passenger fields stored as `[REDACTED]` |
|---|---|
| ![Atlas cluster overview](docs/screenshots/atlas-cluster-overview.png) | ![Atlas redaction](docs/screenshots/atlas-redaction.png) |
 
| Audit documents in Atlas (1) | Audit documents in Atlas (2) |
|---|---|
| ![Atlas audit documents 1](docs/screenshots/atlas-audit-doc1.png) | ![Atlas audit documents 2](docs/screenshots/atlas-audit-doc2.png) |
 
| TTL index on `createdAt` |
|---|
| ![Atlas TTL index](docs/screenshots/atlas-ttl-index.png) |
 
**Tool statistics endpoint** (run locally against Atlas, 9 recorded tool calls)
 
| Part 1 | Part 2 |
|---|---|
| ![Stats endpoint, part 1](docs/screenshots/stats-endpoint-local1.png) | ![Stats endpoint, part 2](docs/screenshots/stats-endpoint-local2.png) |
 
## AWS Deployment & Load Testing
 
To test the seat-locking and booking logic under concurrent load, not only in unit tests, the backend was deployed to AWS as a temporary second environment, load tested with **saved k6 output**, and then torn down. The Render/Vercel production stack was not changed. The raw results are in [`load-testing/results/`](./load-testing/results).
 
**Setup (us-east-1, 4 December 2026)**
- **App server:** one EC2 `t3.micro` (Amazon Linux 2023) running the backend image in Docker, with Redis 7 in a second container on a private Docker network (no published port).
- **Load generator:** a separate EC2 `t3.small` in the same Availability Zone running k6 v2.4.0, reaching the app over the private network.
- **Data:** the existing managed TiDB Cloud Starter cluster, using a separate `skyreserve_loadtest` database over TLS (dropped afterwards). No RDS was used. The Gemini agent was not called during the tests.
- **Secrets:** AWS Systems Manager Parameter Store (SecureString for the database URL and JWT secrets), read when the container starts by an IAM instance role limited to that parameter path. Nothing secret is in the repo or the image.
- **Access:** no SSH key and no open port 22 (Session Manager only). Port 5000 accepted traffic only from the load generator's security group plus one personal /32 for my own checks.
- **Image:** multi-stage Dockerfile, non-root user, health check on `/api/health`. It was built inside AWS on a temporary instance and pulled from a private ECR repository.
 
**Single-seat contention test (50 users, one seat)**
 
50 virtual users tried to lock the same seat at once: **1 winner, 49 clean rejections (HTTP 409), 0 unexpected responses.** One run. Files: [`2026-12-04-double-booking.json`](./load-testing/results/2026-12-04-double-booking.json), [`.txt`](./load-testing/results/2026-12-04-double-booking.txt).
 
**Booking-flow ramp (50 → 200 → 500 virtual users, about 5 minutes)**
 
Each user ran the full flow (lock → create booking → create payment → pay → cancel/unlock) on its own seat of a 600-seat test flight. The only change between the two runs was the Prisma connection pool size, set through `connection_limit` in `DATABASE_URL`. One run each. Results: [pool 3](./load-testing/results/2026-12-04-ramp-pool3.json), [pool 10](./load-testing/results/2026-12-04-ramp-pool10.json) (the matching `.txt` files hold the full terminal output).
 
| | Pool 3 (default on this instance) | Pool 10 |
|---|---|---|
| Peak virtual users | 500 | 500 |
| Bookings created | 12% (1,177 ok, 8,100 failed) | 75% (4,334 ok, 1,415 failed) |
| Completed full flows | 988 | 4,237 |
| Requests per second | about 103 | about 99 |
| p95 request time, all requests | 7.56 s | 9.74 s |
| p95, booking step | 7.57 s | 7.91 s |
| p95, payment create / pay | 10.24 s / 11.31 s | 9.90 s / 10.02 s |
| p95, seat lock (Redis) | 11.7 ms | 14.2 ms |
 
**What this shows**
- With Prisma's default pool of 3 connections on this instance, most bookings failed under 500 users. The app logged `Unable to start a transaction in the given time` in 4,478 log lines during that run, which matches requests queueing for a database connection.
- Raising the pool to 10 raised booking success from 12% to 75% and completed flows from 988 to 4,237.
- Seat locking in Redis stayed fast (p95 about 12 to 14 ms) at 500 users.
 
**What it does not show**
- Latency did not meet the 2 s p95 threshold at either pool size, and both runs also crossed the 5% failed-request threshold (k6 counts every non-2xx response as failed). The pool size explains the failures but not the remaining 8 to 10 second p95.
- CPU was not the limit. The app instance peaked at about 22% and 40% CPU (5-minute averages) with its CPU credit balance steady around 144, and the load generator stayed under about 5%. TiDB's metrics showed roughly 500 and then 1,200 queries per second with query durations in the low milliseconds. I did not identify what the remaining wait is, and I did not test a pool larger than 10.
- One run per setting, one small instance size, Prisma query logging enabled in both runs, and the global rate limiter raised through `RATE_LIMIT_MAX` for the test. Treat the numbers as measurements from these runs, not as a benchmark.
 
**Evidence** (all in [`docs/screenshots/aws/`](./docs/screenshots/aws); account IDs and personal IPs cropped or blurred):
 
| CPU utilization (both instances, both runs) | CPU credit balance |
|---|---|
| ![CloudWatch CPU utilization](docs/screenshots/aws/06-cloudwatch-cpu.png) | ![CloudWatch CPU credit balance](docs/screenshots/aws/07-cloudwatch-credits.png) |
 
| TiDB metrics during the two runs | Containers on the app instance (pool of 10) |
|---|---|
| ![TiDB Cloud metrics](docs/screenshots/aws/08-tidb-metrics.png) | ![Running containers, health check and pool size](docs/screenshots/aws/05-containers-health.png) |
 
| Parameter Store (names and types only) | IAM role (three policies) |
|---|---|
| ![Parameter Store list](docs/screenshots/aws/03-parameter-store-1.png) | ![IAM role permissions](docs/screenshots/aws/04-iam-role.png) |
 
**Teardown:** after the tests, both instances, the ECR repository, the parameters, the security groups, the IAM roles and policy, the access key and the `skyreserve_loadtest` database were deleted, so nothing from this environment is still running.
 
Scripts are in [`load-testing/`](./load-testing) and [`backend/prisma/`](./backend/prisma):
- `booking-load-test.js`: staged 50 → 200 → 500 virtual user run of the full booking flow, one seat per user, per-step timings
- `double-booking-test.js`: concurrent single-seat contention test
- `backend/prisma/load-test-seed.js`: seeds a 600-seat test flight (refuses to run unless the database name ends in `_loadtest`)
- `backend/prisma/reset-load-test-seats.js`: resets that flight between runs (same guard)
 
## Tech Stack
 
**Backend**
- Node.js + Express (modular architecture: controller → service → repository per domain)
- Prisma 6 ORM + MySQL
- Redis (seat locking / distributed locks)
- MongoDB + Mongoose (agent audit logs, TTL index, aggregation pipelines)
- Socket.IO (real-time seat release updates)
- JWT authentication (access + refresh tokens, httpOnly cookies)
- Google Gemini (tool-calling booking agent, RAG policy assistant)
- Jest + Supertest + socket.io-client (test suite), GitHub Actions (CI)
- Swagger / OpenAPI (API docs)
- Helmet, CORS, rate limiting, centralized error handling
 
**Frontend**
- React 19 + Vite
- Material UI (MUI)
- React Router
- Axios (with silent token-refresh interceptor)
- Socket.IO client
- Formik + Yup (forms & validation)
- Framer Motion
 
**Infrastructure (deployed, all free tiers)**
- Frontend: [Vercel](https://vercel.com)
- Backend: [Render](https://render.com)
- Database: [TiDB Cloud Starter](https://www.pingcap.com/tidb-cloud-starter/) (MySQL-compatible)
- Cache / locking: [Upstash](https://upstash.com) (managed Redis)
- Audit logs: [MongoDB Atlas](https://www.mongodb.com/atlas) (M0)
 
## Features
 
- User registration, login, and JWT-based auth with refresh tokens
- Role-based access control (Admin / Customer)
- REST API with 51 route definitions, documented with Swagger
- Flight search and filtering by route and date
- Interactive seat map with live availability
- Real-time seat release via WebSockets when a connection drops
- Booking flow with passenger details, wrapped in a DB transaction
- Idempotent payment processing (Card / UPI / Net Banking / Wallet)
- Booking history ("My Bookings")
- Conversational booking agent and a policy Q&A assistant
- Admin dashboard: manage airlines, aircraft, airports, flights, and users
- Admin agent statistics endpoint (per-tool calls, failures, average and p95 latency)
- Rate limiting, Helmet security headers, centralized error handling
- CI pipeline (GitHub Actions) running the full test suite against real MySQL + Redis services on every push, with enforced coverage thresholds
- Load tested on AWS with k6 (up to 500 concurrent users) with saved results: a single-seat contention test (1 winner of 50) and a connection-pool comparison (pool 3 vs 10: bookings created 12% vs 75%); the environment was torn down afterwards
 
## Project Structure
 
```
skyreserve/
├── .github/workflows/        # CI pipeline
├── ai-agent-service/         # early Python (FastAPI) prototype of the agent; not used in production
├── backend/
│   ├── src/
│   │   ├── modules/         # auth, user, admin, airport, airline, aircraft,
│   │   │                    # flight, flightSeat, booking, payment, agent,
│   │   │                    # policy, summary — each with its own
│   │   │                    # controller/service/repository/routes
│   │   │   └── agent/audit/ # audit logger with MySQL and MongoDB stores
│   │   ├── middleware/      # auth, error handling, rate limiting
│   │   ├── config/          # env, database, redis, mongo
│   │   ├── utils/           # redis locking, redaction, retry logic, cookie options
│   │   └── socket.js        # Socket.IO server, auth, seat release on disconnect
│   ├── prisma/              # schema, migrations, seed script,
│   │                        # load-test-seed.js, reset-load-test-seats.js
│   └── tests/               # Jest + Supertest suites
├── docs/screenshots/        # README images
├── load-testing/            # k6 scripts
└── frontend/
    └── src/
        ├── pages/           # Home, Flights, SeatSelection, Booking, Payment,
        │                    # MyBookings, Admin, Login, Register, etc.
        ├── components/      # reusable UI (seat map, flight cards, agent chat, layout)
        ├── context/         # AuthContext, SocketContext
        ├── services/        # API service layer, matches backend routes 1:1
        ├── api/             # axios instance + token refresh interceptor
        └── routes/          # ProtectedRoute, AdminRoute
```
 
## Getting Started (Local Setup)
 
### Prerequisites
 
- Node.js 20+
- MySQL (local or Docker)
- Redis (local or Docker)
- MongoDB (optional, only if you set `AUDIT_STORAGE=mongo`)
 
### 1. Clone the repo
 
```bash
git clone https://github.com/MADHUMITHA-TV/skyreserve.git
cd skyreserve
```
 
### 2. Backend setup
 
```bash
cd backend
npm install
cp .env.example .env
```
 
Fill in `.env` with your own values. See `.env.example` for every variable and what it's for (`DATABASE_URL`, `REDIS_URL`, JWT secrets, `GEMINI_API_KEY`, `AGENT_MODEL_NAME`, `AUDIT_STORAGE`, `MONGODB_URI`, and so on). Never commit your `.env` file.
 
```bash
npx prisma migrate dev
SEED_ADMIN_PASSWORD="choose-a-strong-password" node prisma/seed.js
npm run dev
```
 
On Windows PowerShell, set the variable first: `$env:SEED_ADMIN_PASSWORD = "choose-a-strong-password"`, then run `node prisma/seed.js`.
 
The seed script creates an admin user (password from `SEED_ADMIN_PASSWORD`, at least 10 characters) and sample flights dated relative to the day you seed.
 
Backend runs on `http://localhost:5000` by default. API docs are at `http://localhost:5000/api-docs`.
 
### 3. Frontend setup
 
```bash
cd ../frontend
npm install
cp .env.example .env
npm run dev
```
 
Frontend runs on `http://localhost:5173` by default.
 
### 4. Run tests
 
```bash
cd backend
npm test
```
 
Requires a running MySQL and Redis instance (see `.env.test` for test DB config; the test database name must end in `_test`). Coverage thresholds are enforced, so the run fails if coverage falls below the floor. To run a single file, add `--coverage=false`, for example `npm test -- tests/seatReleaseOnDisconnect.test.js --coverage=false`.
 
### 5. Load testing (optional)
 
Requires [k6](https://k6.io/docs/get-started/installation/) and a backend reachable from where k6 runs. Use a **dedicated database whose name ends in `_loadtest`**: the seed and reset scripts refuse to run against any other database. The global rate limiter (100 requests per 15 minutes per IP by default) must be raised for the backend under test, or the load test will mostly receive HTTP 429.
 
```bash
# 1. Seed a 600-seat test flight (DATABASE_URL must point at the *_loadtest database)
cd backend
npx prisma migrate deploy
LOADTEST_USER_PASSWORD="choose-a-strong-password" node prisma/load-test-seed.js   # prints the flight id
 
# 2. Run the backend with the rate limit raised
RATE_LIMIT_MAX=1000000 node src/server.js
 
# 3. Run k6 from another machine (settings come from the environment)
cd load-testing
export BASE_URL=http://<backend-host>:5000
export FLIGHT_ID=<flight id printed by the seed script>
export LOGIN_EMAIL=loadtest.user@skyreserve.test
export LOGIN_PASSWORD="<the password used for the seed>"
mkdir -p results
k6 run --summary-export=results/<date>-ramp.json booking-load-test.js
k6 run --summary-export=results/<date>-double-booking.json double-booking-test.js
```
 
Run `node prisma/reset-load-test-seats.js` (against the same `*_loadtest` database) between runs to reset the flight. The booking test needs at least 500 available seats.
 
## Deployment Notes
 
- Backend and frontend are deployed separately (Render + Vercel), so **CORS is environment-driven**. Set `CLIENT_URL` on the backend to your deployed frontend's origin.
- Refresh-token cookies switch to `secure: true` / `sameSite: "none"` automatically in production (`NODE_ENV=production`) to work across the two separate domains.
- The frontend needs `VITE_API_BASE_URL` and `VITE_SOCKET_URL` set at **build time** (Vite bakes these in), pointing at the deployed backend.
- A `vercel.json` rewrite rule is required for client-side routing (React Router) to work correctly on direct navigation/refresh.
- **Gemini model name:** set `AGENT_MODEL_NAME` explicitly on the server. If it is missing, the code falls back to a default model that Google no longer offers to new users, and agent requests fail with a 404.
- **TiDB connection string:** use `?sslaccept=strict` and URL-encode the username and password in `DATABASE_URL`.
- **MongoDB Atlas:** allow only the host's outbound IP ranges in Network Access (never `0.0.0.0/0`), and use a least-privilege database user (readWrite on the audit collection only).
- Production uses free tiers throughout (Render, Vercel, TiDB Cloud Starter, Upstash, MongoDB Atlas M0), so it is a demo environment, not a high-availability setup: Render sleeps when idle, free Upstash databases can be removed after long inactivity, and the Gemini free tier has a daily quota.
 
## Possible Future Improvements
 
- Dynamic pricing (currently a flat rate per passenger)
- Fare classes (Economy / Business)
- Email notifications for booking confirmation and an email verification flow
- Code-splitting the frontend bundle (currently a single large chunk)
- Read the default Gemini model from a single config constant and fail fast at startup if it is not available
- Broadcast `seat:released` when a lock expires by TTL as well (today it is broadcast on disconnect)
 
## License
 
This project is for educational/portfolio purposes.
 
