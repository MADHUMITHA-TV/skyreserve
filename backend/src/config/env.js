import dotenv from "dotenv";

dotenv.config();

const nodeEnv = process.env.NODE_ENV || "development";
const isProduction = nodeEnv === "production";

// Supports a single origin or a comma-separated list, e.g.
// CLIENT_URL="https://skyreserve.vercel.app,https://www.skyreserve.com"
const clientUrls = (process.env.CLIENT_URL || "http://localhost:5173")
  .split(",")
  .map((url) => url.trim())
  .filter(Boolean);

const env = {
  nodeEnv,
  isProduction,
  port: Number(process.env.PORT) || 5000,

  clientUrls,

  jwt: {
    accessSecret: process.env.JWT_ACCESS_SECRET,
    refreshSecret: process.env.JWT_REFRESH_SECRET,
    refreshExpiresIn: process.env.JWT_REFRESH_EXPIRES || "7d"
  },

  redisUrl: process.env.REDIS_URL || "redis://127.0.0.1:6379",

  seatLockTtl: Number(process.env.SEAT_LOCK_TTL) || 300,

  // Rate limiting. Defaults match the original behaviour (100 requests per
  // 15 minutes per IP). Raise through the environment for load testing only.
  rateLimit: {
    windowMs: Number(process.env.RATE_LIMIT_WINDOW_MS) || 15 * 60 * 1000,
    max: Number(process.env.RATE_LIMIT_MAX) || 100
  },

    mongo: {
    uri: process.env.MONGODB_URI,
    auditTtlDays: Number(process.env.AUDIT_TTL_DAYS) || 30
  },

  // "mysql" = old Prisma path (default, current behaviour)
  // "mongo" = new MongoDB path. Flip this to roll back instantly.
  auditStorage: process.env.AUDIT_STORAGE || "mysql",
  agent: {
    geminiApiKey: process.env.GEMINI_API_KEY,
    modelName: process.env.AGENT_MODEL_NAME || "gemini-2.5-flash",
    maxTurns: Number(process.env.AGENT_MAX_TURNS) || 6
  }
};

export default Object.freeze(env);