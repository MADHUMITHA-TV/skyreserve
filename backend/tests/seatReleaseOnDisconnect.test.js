import http from "http";
import request from "supertest";
import { io as ioClient } from "socket.io-client";

import prisma from "../src/config/database.js";
import redisClient from "../src/config/redis.js";
import { initSocket } from "../src/socket.js";
import app from "../src/app.js";
import { createFlightWithOneSeat, createUsersWithTokens } from "./helpers/fixtures.js";

// Resolves with the payload, or rejects if the event never arrives.
const waitFor = (socket, event, ms = 3000) =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`Timed out waiting for "${event}"`)),
      ms
    );
    socket.once(event, (payload) => {
      clearTimeout(timer);
      resolve(payload);
    });
  });

// Resolves if the event does NOT arrive within ms; rejects if it does.
const expectNoEvent = (socket, event, ms = 700) =>
  new Promise((resolve, reject) => {
    const handler = () => reject(new Error(`Unexpected "${event}" event`));
    socket.once(event, handler);
    setTimeout(() => {
      socket.off(event, handler);
      resolve();
    }, ms);
  });

describe("Seat release on socket disconnect", () => {
  let httpServer;
  let io;
  let baseUrl;
  let clients = [];
  let seat;

  const connectClient = (token) =>
    new Promise((resolve, reject) => {
      const client = ioClient(baseUrl, {
        auth: { token },
        transports: ["websocket"],
        reconnection: false,
      });
      clients.push(client);
      client.once("connect", () => resolve(client));
      client.once("connect_error", reject);
    });

  beforeAll(async () => {
    httpServer = http.createServer();
    io = initSocket(httpServer);
    await new Promise((resolve) => httpServer.listen(0, "127.0.0.1", resolve));
    baseUrl = `http://127.0.0.1:${httpServer.address().port}`;
  });

  afterEach(async () => {
    clients.forEach((c) => c.close());
    clients = [];
    if (seat) await redisClient.del(`seat-lock:${seat.id}`);
  });

  afterAll(async () => {
    await new Promise((resolve) => io.close(resolve));
  });

  it("frees the seat and tells other clients when the lock holder disconnects", async () => {
    ({ seat } = await createFlightWithOneSeat());
    const [userA, userB] = await createUsersWithTokens(2);

    const clientA = await connectClient(userA.token);
    const clientB = await connectClient(userB.token);
    const socketIdA = clientA.id;

    // A locks the seat, tied to A's socket.
    const lockRes = await request(app)
      .post(`/api/v1/bookings/lock/${seat.id}`)
      .set("Authorization", `Bearer ${userA.token}`)
      .send({ socketId: socketIdA });
    expect(lockRes.status).toBe(200);
    expect(await redisClient.get(`seat-lock:${seat.id}`)).not.toBeNull();

    // B starts listening, then A's connection drops.
    const released = waitFor(clientB, "seat:released");
    clientA.disconnect();

    const payload = await released;
    expect(payload.seatIds).toEqual([seat.id]);

    // The Redis lock and the socket's lock index are both gone.
    expect(await redisClient.get(`seat-lock:${seat.id}`)).toBeNull();
    expect(await redisClient.exists(`socket-locks:${socketIdA}`)).toBe(0);

    // And B can now take the seat.
    const retry = await request(app)
      .post(`/api/v1/bookings/lock/${seat.id}`)
      .set("Authorization", `Bearer ${userB.token}`)
      .send({ socketId: clientB.id });
    expect(retry.status).toBe(200);
  });

  it("does not broadcast anything when a client that held no locks disconnects", async () => {
    ({ seat } = await createFlightWithOneSeat());
    const [userA, userB] = await createUsersWithTokens(2);

    const clientA = await connectClient(userA.token);
    const clientB = await connectClient(userB.token);

    const quiet = expectNoEvent(clientB, "seat:released");
    clientA.disconnect();

    await quiet;
  });
});