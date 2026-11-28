-- AlterTable
ALTER TABLE `AgentConversation` ADD COLUMN `historyJson` JSON NULL,
    ADD COLUMN `pendingActionJson` JSON NULL;
