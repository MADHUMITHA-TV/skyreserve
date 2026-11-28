import request from "supertest";

import app from "../src/app.js";
import redisClient from "../src/config/redis.js";
import { getSeatLockOwner } from "../src/utils/redisLock.js";
import { createFlightWithOneSeat, createUsersWithTokens } from "./helpers/fixtures.js";

const lock = (token, seatId) =>
  request(app)
    .post(`/api/v1/bookings/lock/${seatId}`)
    .set("Authorization", `Bearer ${token}`)
    .send({});

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

describe("Seat lock expiry", () => {
  let seat;

  afterEach(async () => {
    if (seat) await redisClient.del(`seat-lock:${seat.id}`);
  });

  it("gives every lock a time limit", async () => {
    ({ seat } = await createFlightWithOneSeat());
    const [a] = await createUsersWithTokens(1);

    expect((await lock(a.token, seat.id)).statusCode).toBe(200);

    const ttl = await redisClient.ttl(`seat-lock:${seat.id}`);
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(10); // SEAT_LOCK_TTL in .env.test
  });

  it("frees the seat for someone else once the lock expires", async () => {
    ({ seat } = await createFlightWithOneSeat());
    const [a, b] = await createUsersWithTokens(2);

    expect((await lock(a.token, seat.id)).statusCode).toBe(200);
    expect((await lock(b.token, seat.id)).statusCode).toBe(409); // still held by A

    // Simulate time passing: shorten A's lock to 1 second and wait it out.
    await redisClient.expire(`seat-lock:${seat.id}`, 1);
    await sleep(1500);

    expect((await lock(b.token, seat.id)).statusCode).toBe(200);
    const owner = await getSeatLockOwner(seat.id);
    expect(owner.userId).toBe(b.user.id);
  });
});
