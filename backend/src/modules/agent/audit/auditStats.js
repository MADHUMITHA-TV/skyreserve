import AgentAuditLog from "../agentAuditLog.model.js";

export async function getToolStats(hours) {
  const since = new Date(Date.now() - hours * 3600 * 1000);

  return AgentAuditLog.aggregate([
    { $match: { createdAt: { $gte: since } } },
    {
      $group: {
        _id: "$toolName",
        calls: { $sum: 1 },
        failures: {
          $sum: { $cond: [{ $eq: ["$status", "ERROR"] }, 1, 0] },
        },
        avgLatencyMs: { $avg: "$durationMs" },
        p95: {
          $percentile: { input: "$durationMs", p: [0.95], method: "approximate" },
        },
      },
    },
    {
      $project: {
        _id: 0,
        toolName: "$_id",
        calls: 1,
        failures: 1,
        failureRate: { $round: [{ $divide: ["$failures", "$calls"] }, 4] },
        avgLatencyMs: { $round: ["$avgLatencyMs", 1] },
        p95LatencyMs: { $arrayElemAt: ["$p95", 0] },
      },
    },
    { $sort: { calls: -1 } },
  ]);
}
