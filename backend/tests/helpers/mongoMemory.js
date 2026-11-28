import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";

let server;

// Starts a real, throwaway MongoDB 7 (needed for $percentile) and connects to it.
export async function startMemoryMongo() {
  server = await MongoMemoryServer.create({ binary: { version: "7.0.14" } });
  await mongoose.connect(server.getUri("skyreserve_test"));
}

// Wipes every collection between tests so tests don't affect each other.
export async function clearMemoryMongo() {
  const collections = await mongoose.connection.db.collections();
  for (const c of collections) await c.deleteMany({});
}

export async function stopMemoryMongo() {
  await mongoose.disconnect();
  if (server) await server.stop();
}
