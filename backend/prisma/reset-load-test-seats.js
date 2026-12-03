import { PrismaClient } from "@prisma/client";

// Resets the load-test flight (LT900): removes its bookings and payments and
// puts every seat back to AVAILABLE.
//
// Safety: refuses to run unless the database name ends in "_loadtest".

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

const prisma = new PrismaClient();

const main = async () => {
  const flight = await prisma.flight.findUnique({ where: { flightNumber: "LT900" } });
  if (!flight) {
    console.error("Flight LT900 not found. Run load-test-seed.js first.");
    process.exit(1);
  }

  // 1. Detach seats from bookings and free them
  const seats = await prisma.flightSeat.updateMany({
    where: { flightId: flight.id },
    data: { status: "AVAILABLE", bookingId: null }
  });

  // 2. Remove payments, then bookings (passengers are removed with their booking)
  const payments = await prisma.payment.deleteMany({
    where: { booking: { flightId: flight.id } }
  });
  const bookings = await prisma.booking.deleteMany({
    where: { flightId: flight.id }
  });

  console.log(`Database: ${dbName}`);
  console.log(`Seats reset to AVAILABLE: ${seats.count}`);
  console.log(`Payments removed: ${payments.count}`);
  console.log(`Bookings removed: ${bookings.count}`);
};

main()
  .catch((error) => {
    console.error(error.message);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());