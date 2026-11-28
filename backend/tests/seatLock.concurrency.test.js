import request from "supertest";

import app from "../src/app.js";
import prisma from "../src/config/database.js";
import redisClient from "../src/config/redis.js";
import { generateAccessToken } from "../src/modules/auth/jwt.util.js";
import { getSeatLockOwner } from "../src/utils/redisLock.js";

const RACERS = 7;

async function createFlightWithOneSeat() {
  const from = await prisma.airport.create({
    data: { name: "Chennai Airport", code: "MAA", city: "Chennai", country: "India" },
  });
  const to = await prisma.airport.create({
    data: { name: "Bangalore Airport", code: "BLR", city: "Bangalore", country: "India" },
  });
  const airline = await prisma.airline.create({ data: { name: "Air India", code: "AI" } });
  const aircraft = await prisma.aircraft.create({
    data: { model: "A320", registrationNumber: "VT-RACE", totalSeats: 1, airlineId: airline.id },
  });
  const flight = await prisma.flight.create({
    data: {
      flightNumber: "AI777",
      departureTime: new Date("2026-08-23T09:00:00Z"),
      arrivalTime: new Date("2026-08-23T11:30:00Z"),
      airlineId: airline.id,
      aircraftId: aircraft.id,
      departureAirportId: from.id,
      arrivalAirportId: to.id,
    },
  });
  const seat = await prisma.flightSeat.create({ data: { seatNumber: "1A", flightId: flight.id } });
  return { flight, seat };
}

async function createUsersWithTokens(count) {
  const users = [];
  for (let i = 0; i < count; i++) {
    const user = await prisma.user.create({
      data: {
        firstName: `Racer${i}`,
        lastName: "Test",
        email: `racer${i}@test.com`,
        password: "not-used-in-this-test",
        phone: `90000000${String(i).padStart(2, "0")}`,
      },
    });
    users.push({ user, token: generateAccessToken(user) });
  }
  return users;
}

describe("Seat lock concurrency", () => {
  let seat;

  afterEach(async () => {
    if (seat) await redisClient.del(`seat-lock:${seat.id}`);
  });

  it(`lets exactly one of ${RACERS} simultaneous users lock the same seat`, async () => {
    ({ seat } = await createFlightWithOneSeat());
    const racers = await createUsersWithTokens(RACERS);

    // All requests are fired at the same time.
    const responses = await Promise.all(
      racers.map(({ token }) =>
        request(app)
          .post(`/api/v1/bookings/lock/${seat.id}`)
          .set("Authorization", `Bearer ${token}`)
          .send({})
      )
    );

    const statuses = responses.map((r) => r.statusCode);
    const winners = statuses.filter((s) => s === 200);
    const losers = statuses.filter((s) => s === 409);

    expect(winners).toHaveLength(1);
    expect(losers).toHaveLength(RACERS - 1);

    // The lock in Redis must belong to the user who got the 200.
    const winnerIndex = statuses.indexOf(200);
    const owner = await getSeatLockOwner(seat.id);
    expect(owner.userId).toBe(racers[winnerIndex].user.id);
  });
});
