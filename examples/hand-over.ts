// Hands a conversation to a person: pauses the AI agents the workspace set up in Chatwise on it for two hours,
// unless someone did already. With --resume, they answer again.
// Scopes: conversations:read and messages:reply. The key's creator must be an admin or owner of the workspace.
import { Chatwise, PermissionDeniedError } from '@chatwise/node';

const chatwise = new Chatwise();
const conversationId = '1234';

try {
  if (process.argv.includes('--resume')) {
    // Whoever paused it. The AI agents answer the customer's next message again.
    await chatwise.conversations.resumeAi(conversationId);
    console.log('The AI agents answer again.');
  } else {
    // A teammate, or an AI agent that handed the conversation over, may have paused it. A new pause would replace theirs.
    const { aiPaused, aiPausedUntil } = await chatwise.conversations.get(conversationId);
    if (aiPaused) {
      console.log(`Paused already, ${aiPausedUntil === null ? 'until someone resumes it' : `until ${aiPausedUntil}`}.`);
    } else {
      // `minutes: null` would pause it until someone resumes it.
      const pause = await chatwise.conversations.pauseAi(conversationId, { minutes: 120 });
      console.log(`Left to a person until ${pause.aiPausedUntil}.`);
    }
  }
} catch (error) {
  // The key's creator isn't an admin or owner any more. Nothing changed: an admin has to create a new key.
  if (!(error instanceof PermissionDeniedError && error.code === 'AI_PAUSE_NOT_PERMITTED')) throw error;
  console.error(error.message);
  process.exitCode = 1;
}
