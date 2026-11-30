# SkyReserve: Final Report (for updating the resume)

Owner: Madhumitha T V
Written: 30 Nov 2026
Rule used: every number below comes from something she ran or a screenshot she saved. Nothing is estimated.

## 1. Project in two lines
SkyReserve is a full-stack airline reservation system (React 19, Node.js/Express, Prisma + MySQL, Redis seat locks, Socket.IO, Gemini tool-calling booking agent). The upgrade added MongoDB agent audit logs, a Jest + Supertest test layer, GitHub Actions CI with coverage, and a free-tier live deployment.

## 2. Links
- Live demo: https://skyreserve.vercel.app (backend on Render free tier; first request can take 30-60 s)
- API docs: https://skyreserve-backend.onrender.com/api-docs
- Repo: https://github.com/MADHUMITHA-TV/skyreserve
- Green CI run (#48, 1m 44s): https://github.com/MADHUMITHA-TV/skyreserve/actions/runs/46267790448
- Red CI run (#34, deliberately failing test): https://github.com/MADHUMITHA-TV/skyreserve/actions/runs/46146927948

## 3. Verified numbers

| Item | Value | Source |
|---|---|---|
| Test suites / tests | 13 suites, 47 tests, all passing | local full run + CI |
| Coverage (run #48) | 61.59% statements, 45.68% branches, 40.15% functions, 62.06% lines | CI #48 summary |
| Coverage baseline before upgrade | 49.29% statements | Phase 0 run |
| Coverage thresholds enforced | 55 / 40 / 33 / 55 (stmts / branches / funcs / lines) | jest config |
| CI duration | 1m 17s to 1m 44s (run #48 = 1m 44s) | Actions screenshots |
| Atlas cluster | M0 free tier, MongoDB 8.0.39 | Atlas screenshot |
| `$percentile` accumulator | Ran natively on Atlas 8.0.39 | stats endpoint output |
| Route definitions | 51 (not 43) | code count |
| Agent call time | 17.6 s before fix, 10.2 s with MongoDB up, 7.5 s with MongoDB stopped | her measurements |
| Red CI proof (run #34) | `Tests: 2 failed, 44 passed, 46 total`; deliberate failure `CI proof > fails on purpose to prove CI catches broken tests` | CI log |

Note on run #34: 2 tests failed. One is the deliberate one (confirmed in the log). The second failure's name was not found, so do NOT say both were deliberate and do NOT say what the second one was.

### Stats endpoint, real output for one tool (live deployment, small sample)
`resolve_airport`: 2 calls, 0 failures, failure rate 0, average 57.5 ms, p95 102 ms.
Also `search_flights`: 1 call, 91 ms. Only 3 calls in total, so p95 is indicative only.
Local run against Atlas had 9 recorded tool calls (screenshots saved).

## 4. Real bugs found by tests and how they were fixed
1. Double booking: 7 simultaneous requests for one seat all returned 201. Fixed with an atomic conditional update; one wins, the rest get 409.
2. Payment idempotency race: simultaneous requests with the same key caused 500s. Fixed by treating the unique-constraint failure as "already created" and returning the existing payment.
3. Double payment: 5 simultaneous pay requests all returned 200. Fixed with an atomic claim of the payment status.
4. Idempotency edge case caught by CI: a late request with the same key got 409 instead of the existing payment. Failed CI twice on the old code; the runs after the fix passed (timing-dependent, so evidence not proof). VERIFY BEFORE USING A COUNT: the README says "12 CI runs after the fix all passed", but an earlier note recorded 4 re-runs right after the fix. Count the green runs in the Actions list yourself, and keep the resume wording to "passed on every re-run" without a number.
5. Audit writes blocked the agent (about 2 s per tool call). Fixed with fire-and-forget logging.
6. Lowercase table name worked on Windows, failed on Linux; found by CI.
7. Seat locks never released on disconnect (release function existed but the disconnect handler never called it). Fixed; the new test times out without the fix and passes with it.

## 5. Safe claims vs. claims to avoid

Safe: Node.js, Express, MongoDB, Mongoose, MongoDB Atlas, TTL index, aggregation pipeline ($group, $percentile), Redis, MySQL, Prisma, Socket.IO, Jest, Supertest, GitHub Actions, REST APIs, JWT, Swagger, Render, Vercel.

Avoid:
- TypeScript (the repo is JavaScript)
- Python/FastAPI for this project (ai-agent-service/ is an unused prototype)
- AWS as current hosting (it was a load-testing experiment, now torn down)
- AWS latency figures (raw k6 output was not saved)
- 43 endpoints (use 51), 3m 12s CI (use real range)
- Email verification, dynamic pricing (only listed as future work)

## 6. Resume bullets (pick the ones the job needs)

Backend / MongoDB focused:
- Added a MongoDB (Mongoose, Atlas M0) audit-log layer for a Gemini tool-calling booking agent: per-call tool name, input, output, status and duration, a 30-day TTL index, and redaction of passenger fields before storage.
- Built an admin endpoint using a MongoDB aggregation pipeline (`$group`, `$percentile`) that reports per-tool call count, failure rate, average and p95 latency, verified on Atlas 8.0.39.
- Made audit writes fire-and-forget after finding they blocked the agent; one agent call dropped from 17.6 s to 10.2 s (7.5 s with MongoDB stopped).

Testing / CI focused:
- Built a Jest + Supertest suite (13 suites, 47 tests) and raised statement coverage from 49.29% to 61.59%, with coverage thresholds enforced in CI.
- Set up GitHub Actions CI with MySQL and Redis service containers (runs take about 1m 17s to 1m 44s) and verified it fails on a deliberately broken test.
- Wrote concurrency tests that exposed three race conditions (double booking: 7 of 7 requests succeeded; double payment: 5 of 5; idempotency 500 errors) and fixed them with atomic conditional updates.
- Covered real-time behavior with a real Socket.IO server and clients; found and fixed seat locks that were never released on disconnect.

Deployment:
- Deployed on free tiers: Vercel (React), Render (Node API), TiDB Cloud (MySQL), Upstash (Redis), MongoDB Atlas (audit logs).

## 7. ATS score
Not given here, because an ATS score only means something against a specific job description. In the resume chat, paste the JD with the chosen bullets and ask for a score out of 100 with only the skills that job needs.
