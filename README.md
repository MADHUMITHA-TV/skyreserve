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

- **Distributed seat locking with Redis** — when a user selects a seat, a short-lived lock (`SET NX EX` + a Lua script for safe token-based release) prevents two people from booking the same seat at once. Locks are also tied to the user's Socket.IO connection, so if their browser tab closes or the connection drops, the seat is released automatically and other users see it become available in real time.
- **Idempotent payments** — every checkout generates a unique idempotency key, sent as a header and enforced by a unique DB constraint, so retried or duplicate payment requests (e.g. from a flaky network) can never create two charges for the same booking.
- **Atomic booking transactions** — booking creation, passenger records, and seat status updates all happen inside a single Prisma transaction, so a failure partway through can't leave the database in an inconsistent state.
- **JWT access + refresh token flow** — short-lived (15 min) access tokens paired with a 7-day refresh token delivered via an httpOnly cookie, with a single-flight refresh queue on the frontend so concurrent 401s don't trigger multiple refresh requests.
- **AI booking agent with a confirmation gate** — a Gemini tool-calling agent searches flights, checks seats, locks seats and creates bookings through the existing service layer. Payment and cancellation are behind an explicit confirmation step, so the model can't charge or cancel on its own.
- **RAG policy assistant** — a support chatbot answers baggage, cancellation and refund questions from the airline's policy documents.

## Architecture: three databases, each with one job

| Store | Used for | Why |
|---|---|---|
| **MySQL** via Prisma 6 (TiDB Cloud Starter in production) | Users, flights, seats, bookings, payments | Transactional data that needs constraints and transactions |
| **Redis** (Upstash in production) | Seat locks | Fast, expiring, atomic locks |
| **MongoDB** via Mongoose (Atlas M0 in production) | Agent audit logs only | Schema-flexible, write-heavy logs with a TTL index for automatic expiry |

### Agent audit logging

Every tool call the booking agent makes is recorded (tool name, input, output, status, duration). Passenger details are redacted before storage (`firstName`, `lastName`, `gender` and `age` are stored as `[REDACTED]`). Storage is selected with `AUDIT_STORAGE=mysql|mongo`. Writes are fire-and-forget, so a slow or unavailable log store cannot block the agent.

An admin-only endpoint summarises the logs with a MongoDB aggregation pipeline using `$percentile`:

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

With so few calls, p95 is only indicative.

## Testing and CI

- **Jest + Supertest**: 12 test suites, 45 tests, all passing.
- **Coverage** (last measured run): 59.24% statements, 44.47% branches, 37.79% functions, 59.66% lines, up from a 49.29% statement baseline. Coverage thresholds are enforced, so CI fails if coverage drops below the floor.
- **GitHub Actions CI** runs the full suite against real MySQL and Redis service containers on every push and pull request, prints a coverage summary and uploads the coverage report as an artifact. Recent runs took about 1m 19s to 1m 25s. CI was also checked to go red on a deliberately failing test.

### Real bugs the tests found (and fixed)

- **Double booking:** 7 simultaneous requests for one seat all returned 201. Fixed so only one request wins.
- **Payment idempotency race:** simultaneous requests with the same key caused 500 errors. Fixed by treating a unique-constraint failure as "already created" and returning the existing payment.
- **Double payment:** 5 simultaneous pay requests all returned 200. Fixed with an atomic claim of the payment status.
- **Idempotency edge case caught by CI:** a late request with the same key got 409 instead of the existing payment. It failed twice on the old code and passed 4 re-runs after the fix.
- **Audit writes blocked the agent** (found while testing the MongoDB failure case): each tool call waited about 2 s for the log write. Fixed with fire-and-forget logging. An agent call measured 17.6 s before, 10.2 s with MongoDB up and 7.5 s with MongoDB stopped.
- **Linux vs Windows migration bug:** a lowercase table name that worked on Windows but failed on Linux, found by CI.

## AWS Deployment & Load Testing

To validate the seat-locking and payment logic under real concurrent load — not just unit tests — the backend was also deployed to AWS and load tested independently of the Render/Vercel production stack described below.

**Infrastructure:** EC2 (t3.micro) for the application server and RDS MySQL (db.t4g.micro) for the database, with IAM and security groups configured so RDS only accepts inbound traffic from the EC2 instance's own security group — not the public internet.

**Load testing:** The full booking flow (seat lock → create booking → create payment → complete payment) was tested with [k6](https://k6.io), ramping from 50 to 500 concurrent virtual users against the live endpoints.

- **Bottleneck found:** Prisma's default connection pool (3 connections) caused cascading timeouts under load, with p95 latency around 2.3s.
- **Fix:** Raising `connection_limit` to 20 on the database connection string dropped p95 latency to the 300–700ms range under the same load.
- **Concurrency safety validated:** A dedicated contention test — 50 concurrent requests racing to lock the *same* seat — confirmed the Redis-based lock correctly allows exactly one winner every time, with zero double-bookings.

Scripts used for this are in [`load-testing/`](./load-testing):
- `booking-load-test.js` — staged 50→200→500 VU load test of the full booking flow
- `double-booking-test.js` — concurrent single-seat contention test
- `backend/prisma/load-test-seed.js` — seeds a large seat inventory for load testing
- `backend/prisma/reset-load-test-seats.js` — resets seat inventory between test runs

## Tech Stack

**Backend**
- Node.js + Express (modular architecture: controller → service → repository per domain)
- Prisma 6 ORM + MySQL
- Redis (seat locking / distributed locks)
- MongoDB + Mongoose (agent audit logs, TTL index, aggregation pipelines)
- Socket.IO (real-time seat release updates)
- JWT authentication (access + refresh tokens, httpOnly cookies)
- Google Gemini (tool-calling booking agent, RAG policy assistant)
- Jest + Supertest (test suite), GitHub Actions (CI)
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
- Load-tested separately on: AWS EC2 + RDS (see [AWS Deployment & Load Testing](#aws-deployment--load-testing) above)

## Features

- User registration, login, and JWT-based auth with refresh tokens
- Role-based access control (Admin / Customer)
- Flight search and filtering by route and date
- Interactive seat map with live availability
- Real-time seat lock release via WebSockets
- Booking flow with passenger details, wrapped in a DB transaction
- Idempotent payment processing (Card / UPI / Net Banking / Wallet)
- Booking history ("My Bookings")
- Conversational booking agent and a policy Q&A assistant
- Admin dashboard — manage airlines, aircraft, airports, flights, and users
- Admin agent statistics endpoint (per-tool calls, failures, average and p95 latency)
- Rate limiting, Helmet security headers, centralized error handling
- CI pipeline (GitHub Actions) running the full test suite against real MySQL + Redis services on every push, with enforced coverage thresholds
- Load tested on AWS with k6 (50–500 concurrent users); connection-pool bottleneck identified and fixed; zero double-bookings verified under concurrent contention

## Project Structure

```
skyreserve/
├── .github/workflows/        # CI pipeline
├── backend/
│   ├── src/
│   │   ├── modules/         # auth, user, admin, airport, airline, aircraft,
│   │   │                    # flight, flightSeat, booking, payment, agent —
│   │   │                    # each with its own controller/service/repository/routes
│   │   │   └── agent/audit/ # audit logger with MySQL and MongoDB stores
│   │   ├── middleware/      # auth, error handling, rate limiting
│   │   ├── config/          # env, database, redis, mongo
│   │   ├── utils/           # redis locking, redaction, retry logic, cookie options
│   │   └── socket.js        # Socket.IO server + auth
│   ├── prisma/              # schema, migrations, seed script,
│   │                        # load-test-seed.js, reset-load-test-seats.js
│   └── tests/               # Jest + Supertest suites
├── load-testing/            # k6 scripts for AWS load testing
│   ├── booking-load-test.js
│   └── double-booking-test.js
└── frontend/
    └── src/
        ├── pages/           # Home, Flights, SeatSelection, Booking, Payment,
        │                    # MyBookings, Admin, Login, Register, etc.
        ├── components/      # reusable UI (seat map, flight cards, layout)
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

Fill in `.env` with your own values. See `.env.example` for every variable and what it's for (`DATABASE_URL`, `REDIS_URL`, JWT secrets, `GEMINI_API_KEY`, `AUDIT_STORAGE`, `MONGODB_URI`, and so on). Never commit your `.env` file.

```bash
npx prisma migrate dev
SEED_ADMIN_PASSWORD="choose-a-strong-password" node prisma/seed.js
npm run dev
```

On Windows PowerShell, set the variable first: `$env:SEED_ADMIN_PASSWORD = "choose-a-strong-password"`, then run `node prisma/seed.js`.

The seed script creates an admin user (password from `SEED_ADMIN_PASSWORD`) and sample flights dated relative to the day you seed.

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

Requires a running MySQL and Redis instance (see `.env.test` for test DB config). Coverage thresholds are enforced, so the run fails if coverage falls below the floor.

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
- Production uses free tiers throughout (Render, Vercel, TiDB Cloud Starter, Upstash, MongoDB Atlas M0), so it is a demo environment, not a high-availability setup: Render sleeps when idle and the Gemini free tier has a daily quota.
- The AWS EC2/RDS deployment used for load testing is a separate environment from the Render/Vercel/TiDB/Upstash/Atlas production stack. It exists to validate infrastructure-level scaling behavior (connection pooling, distributed locking under real network conditions) rather than to serve production traffic.

## Possible Future Improvements

- Dynamic pricing (currently a flat rate per passenger)
- Fare classes (Economy / Business)
- Email notifications for booking confirmation
- Code-splitting the frontend bundle (currently a single large chunk)

## License

This project is for educational/portfolio purposes.