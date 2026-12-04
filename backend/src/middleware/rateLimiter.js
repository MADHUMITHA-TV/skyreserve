import rateLimit from "express-rate-limit";
import config from "../config/index.js";

const { windowMs, max } = config.env.rateLimit;

const rateLimiter = rateLimit({
  windowMs,
  max,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: "Too many requests. Please try again later."
  }
});

export default rateLimiter;