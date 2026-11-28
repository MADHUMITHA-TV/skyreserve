import request from "supertest";

import app from "../src/app.js";
import prisma from "../src/config/database.js";
import { createFlightWithOneSeat, createUsersWithTokens } from "./helpers/fixtures.js";

async function userABookingAndPayment() {
  const [a, b] = await createUsersWithTokens(2);
  const { flight, seat } = await createFlightWithOneSeat();
  const authA = { Authorization: `Bearer ${a.token}` };
  const authB = { Authorization: `Bearer ${b.token}` };

  const bookingRes = await request(app)
    .post("/api/v1/bookings")
    .set(authA)
    .send({
      flightId: flight.id,
      seatId: seat.id,
      passengers: [{ firstName: "Test", lastName: "Passenger", age: 30, gender: "FEMALE" }],
    });
  const bookingId = bookingRes.body.data.id;

  const paymentRes = await request(app)
    .post("/api/v1/payments")
    .set(authA)
    .set("Idempotency-Key", "key-access")
    .send({ bookingId, paymentMethod: "UPI" });
  const paymentId = paymentRes.body.data.id;

  return { authA, authB, bookingId, paymentId };
}

describe("Authentication and ownership", () => {
  it("rejects requests with no token", async () => {
    const res = await request(app).get("/api/v1/bookings");
    expect(res.statusCode).toBe(401);
  });

  it("rejects requests with a garbage token", async () => {
    const res = await request(app).get("/api/v1/bookings").set("Authorization", "Bearer not-a-real-token");
    expect(res.statusCode).toBe(401);
  });

  it("lets the owner, but not another user, read a booking", async () => {
    const { authA, authB, bookingId } = await userABookingAndPayment();

    expect((await request(app).get(`/api/v1/bookings/${bookingId}`).set(authA)).statusCode).toBe(200);
    expect((await request(app).get(`/api/v1/bookings/${bookingId}`).set(authB)).statusCode).toBe(403);
  });

  it("stops another user creating a payment for someone else's booking", async () => {
    const { authB, bookingId } = await userABookingAndPayment();

    const res = await request(app)
      .post("/api/v1/payments")
      .set(authB)
      .set("Idempotency-Key", "key-intruder")
      .send({ bookingId, paymentMethod: "UPI" });

    expect(res.statusCode).toBe(403);
  });

  it("stops another user paying someone else's payment", async () => {
    const { authB, paymentId } = await userABookingAndPayment();

    const res = await request(app)
      .post(`/api/v1/payments/${paymentId}/pay`)
      .set(authB)
      .send({ transactionId: "TXN-INTRUDER-1" });

    expect(res.statusCode).toBe(403);

    const payment = await prisma.payment.findUnique({ where: { id: paymentId } });
    expect(payment.status).toBe("PENDING");
  });
});
