import { jest } from "@jest/globals";

// A scripted stand-in for Gemini. Tests queue replies; each call to
// callAgentLLM returns the next one. No network, no quota, same result every time.
const queue = [];

export function resetFakeLLM() {
  queue.length = 0;
  callAgentLLM.mockClear();
}

export function queueLLM(...replies) {
  queue.push(...replies);
}

// Reply builders
export const say = (text) => ({
  functionCalls: [],
  text,
  modelContent: { role: "model", parts: [{ text }] },
});

export const callTool = (name, args = {}, id = `fc-${name}`) => ({
  functionCalls: [{ id, name, args }],
  text: null,
  modelContent: { role: "model", parts: [{ functionCall: { id, name, args } }] },
});

export const callAgentLLM = jest.fn(async () => {
  const next = queue.shift();
  if (!next) throw new Error("Fake LLM: no scripted reply left (test asked for more turns than it queued)");
  return next;
});

// Pass this to jest.unstable_mockModule for agent.llm.js
export const fakeLlmModule = () => ({
  callAgentLLM,
  SYSTEM_PROMPT: "test",
  answerPolicyQuestion: async () => "fake policy answer",
  generateBookingSummary: async () => "fake booking summary",
});
