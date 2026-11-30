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

## AWS Deployment & Load Testing (earlier experiment)

To check the seat-locking and payment logic under concurrent load, not just in unit tests, the backend was also deployed to AWS and load tested separately from the Render/Vercel production stack. That AWS environment has since been torn down to stay within free tiers.

**Infrastructure:** EC2 (t3.micro) for the application server and RDS MySQL (db.t4g.micro) for the database, with IAM and security groups configured so RDS only accepted inbound traffic from the EC2 instance's own security group, not the public internet.

**Load testing:** The full booking flow (seat lock → create booking → create payment → complete payment) was tested with [k6](https://k6.io/), ramping from 50 to 500 concurrent virtual users against the live endpoints.

> **Note on the figures below:** these are what I observed during manual runs. The raw k6 output was printed to the terminal and not saved, so I treat them as observations, not reproducible benchmarks. The automated tests in [Testing and CI](#testing-and-ci) are the verifiable evidence for concurrency safety.

- **Bottleneck found:** Prisma's default connection pool (3 connections) caused cascading timeouts under load, with p95 latency around 2.3 s.
- **Fix:** Raising `connection_limit` to 20 on the database connection string brought p95 down to roughly 300–700 ms under the same load.
- **Concurrency safety:** A dedicated contention test (50 concurrent requests racing to lock the same seat) showed the Redis-based lock allowing exactly one winner, with no double-bookings.

Scripts used for this are in [`load-testing/`](./load-testing):
- `booking-load-test.js`: staged 50→200→500 VU load test of the full booking flow
- `double-booking-test.js`: concurrent single-seat contention test
- `backend/prisma/load-test-seed.js`: seeds a large seat inventory for load testing
- `backend/prisma/reset-load-test-seats.js`: resets seat inventory between test runs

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
- Load tested on AWS with k6 (50–500 concurrent users); connection-pool bottleneck identified and fixed (figures from manual runs, raw output not retained)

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

Requires [k6](https://k6.io/docs/get-started/installation/) installed locally and the backend deployed somewhere reachable (e.g. AWS EC2).

```bash
cd backend
node prisma/load-test-seed.js   # seeds a large seat inventory on a dedicated test flight
cd ../load-testing
k6 run booking-load-test.js     # full booking-flow load test (50→200→500 VUs)
k6 run double-booking-test.js   # concurrent single-seat contention test
```

Run `node prisma/reset-load-test-seats.js` between runs to reset seat inventory back to available.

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
