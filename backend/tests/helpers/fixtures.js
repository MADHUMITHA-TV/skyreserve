import prisma from "../../src/config/database.js";
import { generateAccessToken } from "../../src/modules/auth/jwt.util.js";

export async function createFlightWithOneSeat() {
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

export async function createUsersWithTokens(count) {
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
