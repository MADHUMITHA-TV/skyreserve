import request from "supertest";

import app from "../src/app.js";
import prisma from "../src/config/database.js";
import { createFlightWithOneSeat, createUsersWithTokens } from "./helpers/fixtures.js";

const RACERS = 7;

describe("Booking concurrency", () => {
  it(`creates exactly one booking when ${RACERS} users book the same seat at once`, async () => {
    const { flight, seat } = await createFlightWithOneSeat();
    const racers = await createUsersWithTokens(RACERS);

    // Nobody locks the seat first. Everyone calls POST /bookings at the same time.
    const responses = await Promise.all(
      racers.map(({ token }) =>
        request(app)
          .post("/api/v1/bookings")
          .set("Authorization", `Bearer ${token}`)
          .send({
            flightId: flight.id,
            seatId: seat.id,
            passengers: [{ firstName: "Test", lastName: "Passenger", age: 30, gender: "FEMALE" }],
          })
      )
    );

    const statuses = responses.map((r) => r.statusCode);
    console.log("Booking race statuses:", statuses.join(", "));

    expect(statuses.filter((s) => s === 201)).toHaveLength(1);

    // The database must agree: one booking, and the seat points at it.
    const bookings = await prisma.booking.findMany({ where: { flightId: flight.id } });
    expect(bookings).toHaveLength(1);

    const seatAfter = await prisma.flightSeat.findUnique({ where: { id: seat.id } });
    expect(seatAfter.bookingId).toBe(bookings[0].id);
  });
});
