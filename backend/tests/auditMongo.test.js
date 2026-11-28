import request from "supertest";
import mongoose from "mongoose";

import prisma from "../src/config/database.js";
import { startMemoryMongo, clearMemoryMongo, stopMemoryMongo } from "./helpers/mongoMemory.js";

// Must be set BEFORE the app modules are loaded (they read it on import).
process.env.AUDIT_STORAGE = "mongo";

let app, AgentAuditLog, recordToolCall, generateAccessToken, config;

beforeAll(async () => {
  ({ default: app } = await import("../src/app.js"));
  ({ default: AgentAuditLog } = await import("../src/modules/agent/agentAuditLog.model.js"));
  ({ recordToolCall } = await import("../src/modules/agent/audit/auditLogger.js"));
  ({ generateAccessToken } = await import("../src/modules/auth/jwt.util.js"));
  ({ default: config } = await import("../src/config/index.js"));

  await startMemoryMongo();
  await AgentAuditLog.init(); // builds the indexes
}, 300000);

beforeEach(async () => {
  await clearMemoryMongo();
});

afterAll(async () => {
  await stopMemoryMongo();
}, 60000);

const record = (overrides = {}) => ({
  conversationId: "conv-1",
  userId: "user-1",
  toolName: "lock_seat",
  input: { seat_id: "s1" },
  output: { success: true },
  status: "SUCCESS",
  errorMessage: null,
  durationMs: 10,
  ...overrides,
});

describe("MongoDB audit logging", () => {
  it("stores tool calls but redacts passenger data and secrets", async () => {
    await recordToolCall(
      record({
        toolName: "create_booking",
        input: {
          flight_id: "f1",
          passengers: [{ firstName: "Asha", lastName: "Kumar", age: 30, gender: "FEMALE" }],
        },
        output: { success: true, lockToken: "secret-lock-token-123" },
      })
    );

    const doc = await AgentAuditLog.findOne({ toolName: "create_booking" }).lean();
    const text = JSON.stringify(doc);

    expect(text).toContain("f1"); // normal data is kept
    expect(text).toContain("[REDACTED]");
    expect(text).not.toContain("Asha");
    expect(text).not.toContain("Kumar");
    expect(text).not.toContain("secret-lock-token-123");
  });

  it("creates the expiry (TTL) index and the statistics index", async () => {
    const indexes = await AgentAuditLog.collection.indexes();

    const ttl = indexes.find((i) => i.key.createdAt === 1 && i.expireAfterSeconds !== undefined);
    expect(ttl).toBeDefined();
    expect(ttl.expireAfterSeconds).toBe(config.env.mongo.auditTtlDays * 86400);

    expect(indexes.some((i) => i.key.toolName === 1 && i.key.createdAt === -1)).toBe(true);
  });
});

describe("Admin tool-stats endpoint", () => {
  async function tokens() {
    const admin = await prisma.user.create({
      data: { firstName: "Admin", lastName: "T", email: "admin-stats@test.com", password: "x", phone: "9100000001", role: "ADMIN" },
    });
    const customer = await prisma.user.create({
      data: { firstName: "Cust", lastName: "T", email: "cust-stats@test.com", password: "x", phone: "9100000002" },
    });
    return {
      admin: { Authorization: `Bearer ${generateAccessToken(admin)}` },
      customer: { Authorization: `Bearer ${generateAccessToken(customer)}` },
    };
  }

  const url = "/api/v1/admin/agent/tool-stats";

  it("computes calls, failures, average and percentile per tool (and ignores old data)", async () => {
    await AgentAuditLog.insertMany([
      record({ toolName: "lock_seat", durationMs: 10 }),
      record({ toolName: "lock_seat", durationMs: 20 }),
      record({ toolName: "lock_seat", durationMs: 30 }),
      record({ toolName: "lock_seat", durationMs: 40, status: "ERROR", errorMessage: "taken" }),
      record({ toolName: "search_flights", durationMs: 100 }),
      record({ toolName: "search_flights", durationMs: 300 }),
      // 100 hours old: outside the 24-hour window
      record({ toolName: "resolve_airport", durationMs: 5, createdAt: new Date(Date.now() - 100 * 3600 * 1000) }),
    ]);

    const { admin } = await tokens();
    const res = await request(app).get(`${url}?hours=24`).set(admin);

    expect(res.statusCode).toBe(200);
    expect(res.body.data.hours).toBe(24);

    const tools = res.body.data.tools;
    console.log("Stats output:", JSON.stringify(tools));

    expect(tools.map((t) => t.toolName)).toEqual(["lock_seat", "search_flights"]); // most calls first

    const lock = tools.find((t) => t.toolName === "lock_seat");
    expect(lock.calls).toBe(4);
    expect(lock.failures).toBe(1);
    expect(lock.failureRate).toBe(0.25);
    expect(lock.avgLatencyMs).toBe(25);
    expect(lock.p95LatencyMs).toBeGreaterThanOrEqual(30);
    expect(lock.p95LatencyMs).toBeLessThanOrEqual(40);

    const search = tools.find((t) => t.toolName === "search_flights");
    expect(search.calls).toBe(2);
    expect(search.failures).toBe(0);
    expect(search.avgLatencyMs).toBe(200);
  });

  it("enforces access rules and input checks", async () => {
    const { admin, customer } = await tokens();

    expect((await request(app).get(url)).statusCode).toBe(401);
    expect((await request(app).get(url).set(customer)).statusCode).toBe(403);
    expect((await request(app).get(`${url}?hours=0`).set(admin)).statusCode).toBe(400);
  });
});

describe("Audit failure isolation", () => {
  it("never throws when MongoDB is unreachable", async () => {
    await mongoose.disconnect(); // simulate the database being down
    await expect(recordToolCall(record())).resolves.toBeUndefined();
  });
});
