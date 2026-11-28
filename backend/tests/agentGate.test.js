import { jest } from "@jest/globals";
import request from "supertest";

import prisma from "../src/config/database.js";
import { createFlightWithOneSeat, createUsersWithTokens } from "./helpers/fixtures.js";
import {
  callAgentLLM,
  callTool,
  say,
  queueLLM,
  resetFakeLLM,
  fakeLlmModule,
} from "./helpers/fakeLLM.js";

// Replace Gemini and the audit logger BEFORE the app is loaded.
jest.unstable_mockModule("../src/modules/agent/agent.llm.js", () => fakeLlmModule());
jest.unstable_mockModule("../src/modules/agent/audit/auditLogger.js", () => ({
  recordToolCall: jest.fn(async () => {}),
}));

let app;

beforeAll(async () => {
  ({ default: app } = await import("../src/app.js"));
});

beforeEach(() => resetFakeLLM());

async function setupPendingPayment() {
  const { flight, seat } = await createFlightWithOneSeat();
  const [{ token }] = await createUsersWithTokens(1);
  const auth = { Authorization: `Bearer ${token}` };

  const bookingRes = await request(app)
    .post("/api/v1/bookings")
    .set(auth)
    .send({
      flightId: flight.id,
      seatId: seat.id,
      passengers: [{ firstName: "Test", lastName: "Passenger", age: 30, gender: "FEMALE" }],
    });
  const bookingId = bookingRes.body.data.id;

  const paymentRes = await request(app)
    .post("/api/v1/payments")
    .set(auth)
    .set("Idempotency-Key", "key-gate")
    .send({ bookingId, paymentMethod: "UPI" });

  return { auth, bookingId, paymentId: paymentRes.body.data.id };
}

const chat = (auth, body) => request(app).post("/api/v1/agent/chat").set(auth).send(body);
const paymentStatus = async (id) => (await prisma.payment.findUnique({ where: { id } })).status;
const bookingStatus = async (id) => (await prisma.booking.findUnique({ where: { id } })).status;

// The "model" asks to confirm the payment; the agent should stop and ask the user.
async function pausedAtGate() {
  const ctx = await setupPendingPayment();
  queueLLM(callTool("confirm_payment", { payment_id: ctx.paymentId }));
  const res = await chat(ctx.auth, { message: "Pay for my booking" });
  return { ...ctx, conversationId: res.body.data.conversationId, res };
}

describe("Agent confirmation gate", () => {
  it("pauses and asks before charging, and charges nothing yet", async () => {
    const { res, paymentId, bookingId } = await pausedAtGate();

    expect(res.statusCode).toBe(200);
    expect(res.body.data.requiresConfirmation).toBe(true);
    expect(res.body.data.pendingAction).toBe("confirm_payment");
    expect(res.body.data.reply).toMatch(/charge/i);

    expect(await paymentStatus(paymentId)).toBe("PENDING");
    expect(await bookingStatus(bookingId)).toBe("PENDING");
  });

  it("does NOT charge when the user only types free text like 'yes'", async () => {
    const { auth, conversationId, paymentId } = await pausedAtGate();

    const res = await chat(auth, { conversationId, message: "yes" });

    expect(res.body.data.requiresConfirmation).toBe(true);
    expect(await paymentStatus(paymentId)).toBe("PENDING");
    expect(callAgentLLM).toHaveBeenCalledTimes(1); // the model was not asked again
  });

  it("charges only after an explicit confirm flag", async () => {
    const { auth, conversationId, paymentId, bookingId } = await pausedAtGate();
    queueLLM(say("Your payment is done."));

    const res = await chat(auth, { conversationId, confirm: true });

    expect(res.statusCode).toBe(200);
    expect(res.body.data.requiresConfirmation).toBe(false);
    expect(res.body.data.reply).toBe("Your payment is done.");
    expect(await paymentStatus(paymentId)).toBe("SUCCESS");
    expect(await bookingStatus(bookingId)).toBe("CONFIRMED");
  });

  it("leaves everything untouched when the user declines", async () => {
    const { auth, conversationId, paymentId, bookingId } = await pausedAtGate();
    queueLLM(say("Okay, I have stopped."));

    const res = await chat(auth, { conversationId, confirm: false });

    expect(res.statusCode).toBe(200);
    expect(res.body.data.requiresConfirmation).toBe(false);
    expect(await paymentStatus(paymentId)).toBe("PENDING");
    expect(await bookingStatus(bookingId)).toBe("PENDING");
  });
});
