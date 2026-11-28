import mongoose from "mongoose";
import config from "../../config/index.js";

const TTL_SECONDS = config.env.mongo.auditTtlDays * 24 * 60 * 60;

const agentAuditLogSchema = new mongoose.Schema(
  {
    conversationId: { type: String, required: true },
    userId: { type: String, required: true },
    toolName: { type: String, required: true },
    input: { type: mongoose.Schema.Types.Mixed },
    output: { type: mongoose.Schema.Types.Mixed },
    status: { type: String, enum: ["SUCCESS", "ERROR"], required: true },
    errorMessage: { type: String, default: null },
    durationMs: { type: Number },
    createdAt: { type: Date, default: Date.now },
  },
  {
    collection: "agent_audit_logs",
    versionKey: false,
    // If MongoDB is down, fail immediately instead of queueing writes
    // for 10 seconds. A dead logger must never slow a booking.
    bufferCommands: false,
  }
);

// 1) TTL index: MongoDB deletes documents 30 days after createdAt.
agentAuditLogSchema.index({ createdAt: 1 }, { expireAfterSeconds: TTL_SECONDS });

// 2) Statistics index: "per tool, last N hours" uses toolName + createdAt.
agentAuditLogSchema.index({ toolName: 1, createdAt: -1 });

export default mongoose.models.AgentAuditLog ||
  mongoose.model("AgentAuditLog", agentAuditLogSchema);
