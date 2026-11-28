import request from "supertest";

import app from "../src/app.js";
import prisma from "../src/config/database.js";
import { createFlightWithOneSeat, createUsersWithTokens } from "./helpers/fixtures.js";

const ATTEMPTS = 5;

async function createPendingBooking() {
  const { flight, seat } = await createFlightWithOneSeat();
  const [{ token }] = await createUsersWithTokens(1);

  const res = await request(app)
    .post("/api/v1/bookings")
    .set("Authorization", `Bearer ${token}`)
    .send({
      flightId: flight.id,
      seatId: seat.id,
      passengers: [{ firstName: "Test", lastName: "Passenger", age: 30, gender: "FEMALE" }],
    });

  expect(res.statusCode).toBe(201);
  return { token, bookingId: res.body.data.id };
}

const createPayment = (token, bookingId, key) =>
  request(app)
    .post("/api/v1/payments")
    .set("Authorization", `Bearer ${token}`)
    .set("Idempotency-Key", key)
    .send({ bookingId, paymentMethod: "UPI" });

describe("Payment idempotency", () => {
  it(`returns the same payment when the same key is sent ${ATTEMPTS} times, one after another`, async () => {
    const { token, bookingId } = await createPendingBooking();

    const responses = [];
    for (let i = 0; i < ATTEMPTS; i++) {
      responses.push(await createPayment(token, bookingId, "key-sequential"));
    }

    console.log("Sequential statuses:", responses.map((r) => r.statusCode).join(", "));

    expect(responses.every((r) => r.statusCode === 201)).toBe(true);
    const ids = new Set(responses.map((r) => r.body.data.id));
    expect(ids.size).toBe(1);

    expect(await prisma.payment.count({ where: { bookingId } })).toBe(1);
  });

  it(`returns the same payment when the same key is sent ${ATTEMPTS} times at once`, async () => {
    const { token, bookingId } = await createPendingBooking();

    const responses = await Promise.all(
      Array.from({ length: ATTEMPTS }, () => createPayment(token, bookingId, "key-simultaneous"))
    );

    console.log("Simultaneous statuses:", responses.map((r) => r.statusCode).join(", "));

    expect(responses.every((r) => r.statusCode === 201)).toBe(true);
    const ids = new Set(responses.map((r) => r.body.data.id));
    expect(ids.size).toBe(1);

    expect(await prisma.payment.count({ where: { bookingId } })).toBe(1);
  });
});
