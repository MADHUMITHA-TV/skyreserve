import ApiResponse from "../../utils/ApiResponse.js";
import config from "../../config/index.js";
import logger from "../../config/logger.js";
import { getToolStats } from "./audit/auditStats.js";

export const toolStats = async (req, res) => {
  const hours = req.query.hours === undefined ? 24 : Number(req.query.hours);

  if (!Number.isInteger(hours) || hours < 1 || hours > 720) {
    return res
      .status(400)
      .json(new ApiResponse(false, "hours must be a whole number between 1 and 720"));
  }

  if (config.env.auditStorage !== "mongo") {
    return res
      .status(503)
      .json(new ApiResponse(false, "Audit statistics require AUDIT_STORAGE=mongo"));
  }

  try {
    const tools = await getToolStats(hours);
    return res.status(200).json(
      new ApiResponse(true, "Agent tool statistics fetched successfully", { hours, tools })
    );
  } catch (err) {
    logger.error(`Audit statistics query failed: ${err.message}`);
    return res
      .status(503)
      .json(new ApiResponse(false, "Audit statistics are temporarily unavailable"));
  }
};
