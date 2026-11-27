import { Router } from "express";

import authMiddleware from "../../middleware/auth.middleware.js";
import authorizeRoles from "../../middleware/role.middleware.js";
import { toolStats } from "./agent.stats.controller.js";

const router = Router();

/**
 * @swagger
 * /api/v1/admin/agent/tool-stats:
 *   get:
 *     summary: Per-tool statistics for agent tool calls (admin only)
 *     description: >
 *       Reads the MongoDB audit log and returns, for each agent tool, the number
 *       of calls, failures, failure rate, average latency and approximate
 *       95th-percentile latency over the last N hours.
 *     tags: [Admin]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: hours
 *         schema:
 *           type: integer
 *           minimum: 1
 *           maximum: 720
 *           default: 24
 *         description: Look-back window in hours.
 *     responses:
 *       200:
 *         description: Statistics fetched successfully
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                   example: true
 *                 data:
 *                   type: object
 *                   properties:
 *                     hours:
 *                       type: integer
 *                       example: 24
 *                     tools:
 *                       type: array
 *                       items:
 *                         type: object
 *                         properties:
 *                           toolName:
 *                             type: string
 *                             example: lock_seat
 *                           calls:
 *                             type: integer
 *                             example: 4
 *                           failures:
 *                             type: integer
 *                             example: 1
 *                           failureRate:
 *                             type: number
 *                             example: 0.25
 *                           avgLatencyMs:
 *                             type: number
 *                             example: 25
 *                           p95LatencyMs:
 *                             type: number
 *                             example: 40
 *       400:
 *         description: Invalid hours value
 *       401:
 *         description: Unauthorized
 *       403:
 *         description: Forbidden - Admin access required
 *       503:
 *         description: Audit storage unavailable
 */
router.get("/tool-stats", authMiddleware, authorizeRoles("ADMIN"), toolStats);

export default router;
