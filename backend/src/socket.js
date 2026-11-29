import { Server } from "socket.io";
import jwt from "jsonwebtoken";

import config from "./config/index.js";
import logger from "./config/logger.js";
import { releaseLocksForSocket } from "./utils/redisLock.js";

let io;

export const initSocket = (server) => {
  io = new Server(server, {
    cors: {
      origin: config.env.clientUrls,
      methods: ["GET", "POST"],
      credentials: true
    }
  });

  // Authenticate socket connection
  io.use((socket, next) => {
    const token = socket.handshake.auth.token;

    if (!token) {
      return next(new Error("Unauthorized"));
    }

    try {
      const decoded = jwt.verify(
        token,
        config.env.jwt.accessSecret
      );

      socket.userId = decoded.id;

      next();
    } catch (err) {
      return next(new Error("Invalid Token"));
    }
  });

  io.on("connection", (socket) => {
    logger.info(`Socket connected: user ${socket.userId}`);

    socket.on("disconnect", async () => {
      logger.info(`Socket disconnected: user ${socket.userId}`);

      // Release every seat lock this connection was holding, then tell
      // the other connected clients so their seat maps update live.
      try {
        const seatIds = await releaseLocksForSocket(socket.id);

        if (seatIds.length > 0) {
          io.emit("seat:released", { seatIds });
        }
      } catch (error) {
        logger.error(
          `Failed to release seat locks for socket ${socket.id}: ${error.message}`
        );
      }
    });
  });

  return io;
};

export const getIO = () => io;