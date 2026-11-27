import mongoose from "mongoose";
import logger from "./logger.js";
import config from "./index.js";

export const connectMongo = async () => {
  const { uri } = config.env.mongo;

  if (!uri) {
    logger.warn("MONGODB_URI not set; MongoDB audit storage disabled");
    return false;
  }

  try {
    await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 });
    logger.info("MongoDB connected");
  } catch (err) {
    logger.error(`MongoDB connection failed: ${err.message}`);
    return false;
  }

  try {
    // Make sure the TTL and statistics indexes exist (safe to repeat).
    const { default: AgentAuditLog } = await import(
      "../modules/agent/agentAuditLog.model.js"
    );
    await AgentAuditLog.init();
  } catch (err) {
    logger.error(`MongoDB index setup failed: ${err.message}`);
  }

  return true;
};

export const disconnectMongo = async () => {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
};
