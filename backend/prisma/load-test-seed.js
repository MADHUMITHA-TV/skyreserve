import { PrismaClient } from "@prisma/client";
import bcrypt from "bcrypt";

// Seeds ONE dedicated load-test flight with 600 seats and ONE test customer.
//
// Safety: refuses to run unless the database name ends in "_loadtest", so it
// can never touch the live "skyreserve" database. The test user's password
// comes from the environment and is never stored in the repository.

const getDbName = () => {
  try {
    return new URL(process.env.DATABASE_URL).pathname.replace(/^\//, "");
  } catch {
    return "";
  }
};

const dbName = getDbName();
if (!/_loadtest$/.test(dbName)) {
  console.error(`Refusing to run: database "${dbName}" does not end in _loadtest`);
  process.exit(1);
}

const password = process.env.LOADTEST_USER_PASSWORD;
if (!password || password.length < 10) {
  console.error("Set LOADTEST_USER_PASSWORD (10+ characters) before running");
  process.exit(1);
}

const prisma = new PrismaClient();

const main = async () => {
  console.log(`Seeding database: ${dbName}`);

  const user = await prisma.user.upsert({
    where: { email: "loadtest.user@skyreserve.test" },
    update: {},
    create: {
      firstName: "Load",
      lastName: "Test",
      email: "loadtest.user@skyreserve.test",
      password: await bcrypt.hash(password, 10),
      role: "CUSTOMER",
      emailVerified: true
    }
  });

  const airline = await prisma.airline.upsert({
    where: { code: "LT" },
    update: {},
    create: { name: "Load Test Airways", code: "LT" }
  });

  const from = await prisma.airport.upsert({
    where: { code: "LTA" },
    update: {},
    create: { name: "Load Test Airport A", code: "LTA", city: "Testville", country: "Testland" }
  });

  const to = await prisma.airport.upsert({
    where: { code: "LTB" },
    update: {},
    create: { name: "Load Test Airport B", code: "LTB", city: "Checkburg", country: "Testland" }
  });

  const aircraft = await prisma.aircraft.upsert({
    where: { registrationNumber: "VT-LT600" },
    update: {},
    create: {
      model: "Load Test 600",
      registrationNumber: "VT-LT600",
      totalSeats: 600,
      status: "ACTIVE",
      airlineId: airline.id
    }
  });

  const departure = new Date();
  departure.setUTCDate(departure.getUTCDate() + 30);
  departure.setUTCHours(6, 0, 0, 0);
  const arrival = new Date(departure.getTime() + 2 * 60 * 60 * 1000);

  let flight = await prisma.flight.findUnique({ where: { flightNumber: "LT900" } });
  if (!flight) {
    flight = await prisma.flight.create({
      data: {
        flightNumber: "LT900",
        departureTime: departure,
        arrivalTime: arrival,
        status: "SCHEDULED",
        airlineId: airline.id,
        aircraftId: aircraft.id,
        departureAirportId: from.id,
        arrivalAirportId: to.id
      }
    });
  }

  // 100 rows x 6 seats (A-F) = 600 seats
  const seatData = [];
  for (let row = 1; row <= 100; row++) {
    for (const letter of ["A", "B", "C", "D", "E", "F"]) {
      seatData.push({
        seatNumber: `${row}${letter}`,
        status: "AVAILABLE",
        flightId: flight.id
      });
    }
  }
  await prisma.flightSeat.createMany({ data: seatData, skipDuplicates: true });

  const seatCount = await prisma.flightSeat.count({ where: { flightId: flight.id } });

  console.log(`Test user: ${user.email}`);
  console.log(`Flight LT900 id: ${flight.id}`);
  console.log(`Seats on flight: ${seatCount}`);
};

main()
  .catch((error) => {
    console.error(error.message);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());