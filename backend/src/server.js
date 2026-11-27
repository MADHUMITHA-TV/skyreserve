import http from "http";
import app from "./app.js";
import config from "./config/index.js";
import logger from "./config/logger.js";
import { connectDatabase, disconnectDatabase } from "./config/database.js";
import redisClient, { connectRedis } from "./config/redis.js";
import { connectMongo, disconnectMongo } from "./config/mongo.js";
import { initSocket } from "./socket.js";

const { port } = config.env;

const startServer = async () => {
  try {
    await connectDatabase();
    await connectRedis();

    // MongoDB is only needed for audit logs, and a failure here is NOT fatal:
    // bookings must keep working even if the audit database is down.
    if (config.env.auditStorage === "mongo") {
      await connectMongo();
    }

    const server = http.createServer(app);

    initSocket(server);

    server.listen(port, () => {
      logger.info(`🚀 SkyReserve Server running on port ${port}`);
    });

    const shutdown = async (signal) => {
      logger.info(`${signal} received, shutting down`);
      server.close();
      await disconnectMongo();
      await disconnectDatabase();
      if (redisClient.isOpen) {
        await redisClient.quit();
      }
      process.exit(0);
    };

    process.on("SIGINT", () => shutdown("SIGINT"));
    process.on("SIGTERM", () => shutdown("SIGTERM"));
  } catch (error) {
    logger.error(error.message);
    process.exit(1);
  }
};

startServer();
