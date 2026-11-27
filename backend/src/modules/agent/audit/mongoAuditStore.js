import AgentAuditLog from "../agentAuditLog.model.js";
import { redact } from "../../../utils/redact.js";

const WRITE_TIMEOUT_MS = 2000;

export async function writeToMongo(record) {
  const doc = {
    ...record,
    input: redact(record.input),
    output: redact(record.output),
    errorMessage: record.errorMessage ?? null,
  };

  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(
      () => reject(new Error("MongoDB audit write timed out")),
      WRITE_TIMEOUT_MS
    );
  });

  try {
    await Promise.race([AgentAuditLog.create(doc), timeout]);
  } finally {
    clearTimeout(timer);
  }
}
