import config from "../../../config/index.js";
import logger from "../../../config/logger.js";
import { writeToMysql } from "./mysqlAuditStore.js";
import { writeToMongo } from "./mongoAuditStore.js";

const stores = { mysql: writeToMysql, mongo: writeToMongo };

export async function recordToolCall(record) {
  const target = config.env.auditStorage;
  try {
    const write = stores[target] ?? writeToMysql;
    await write(record);
  } catch (err) {
    // Logging must never break a booking: report it and carry on.
    logger.error(`Audit log write failed (${target}): ${err.message}`);
  }
}
