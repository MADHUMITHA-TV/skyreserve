import prisma from "../../../config/database.js";

export async function writeToMysql({
  conversationId, userId, toolName, input, output, status, errorMessage, durationMs,
}) {
  await prisma.agentToolCall.create({
    data: {
      conversationId, userId, toolName, input,
      output: output ?? undefined,
      status, errorMessage, durationMs,
    },
  });
}
