import request from "supertest";

import app from "../src/app.js";
import prisma from "../src/config/database.js";
import { createFlightWithOneSeat, createUsersWithTokens } from "./helpers/fixtures.js";

const ATTEMPTS = 5;

describe("Payment confirmation concurrency", () => {
  it(`completes the payment exactly once when pay is clicked ${ATTEMPTS} times at once`, async () => {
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
    expect(bookingRes.statusCode).toBe(201);
    const bookingId = bookingRes.body.data.id;

    const paymentRes = await request(app)
      .post("/api/v1/payments")
      .set(auth)
      .set("Idempotency-Key", "key-pay-race")
      .send({ bookingId, paymentMethod: "UPI" });
    expect(paymentRes.statusCode).toBe(201);
    const paymentId = paymentRes.body.data.id;

    // Five "Pay" clicks at the same moment.
    const responses = await Promise.all(
      Array.from({ length: ATTEMPTS }, () =>
        request(app)
          .post(`/api/v1/payments/${paymentId}/pay`)
          .set(auth)
          .send({ transactionId: "TXN-RACE-12345" })
      )
    );

    const statuses = responses.map((r) => r.statusCode);
    console.log("Pay race statuses:", statuses.join(", "));

    // Exactly one request may complete the payment.
    expect(statuses.filter((s) => s === 200)).toHaveLength(1);
    // None may crash.
    expect(statuses.filter((s) => s >= 500)).toHaveLength(0);

    // Final state must be consistent.
    const payment = await prisma.payment.findUnique({ where: { id: paymentId } });
    const booking = await prisma.booking.findUnique({ where: { id: bookingId } });
    const seatAfter = await prisma.flightSeat.findUnique({ where: { id: seat.id } });
    expect(payment.status).toBe("SUCCESS");
    expect(booking.status).toBe("CONFIRMED");
    expect(seatAfter.status).toBe("BOOKED");
  });
});
