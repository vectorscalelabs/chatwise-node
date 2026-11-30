// Finds an approved template by its name and sends it.
// Scopes: templates:read and messages:send.
import { APIError, Chatwise } from '@chatwise/node';

const chatwise = new Chatwise();

const { data: [template] } = await chatwise.whatsappTemplates.list({ name: 'order_ready', language: 'en_US', sendable: true });
if (!template) throw new Error('There is no approved order_ready template.');

try {
  const { from } = await chatwise.messages.send({
    to: '12025550147',
    templateId: template.id,
    templateParams: [{ parameter_name: 'order_number', text: 'A-1042' }],
  });
  console.log(`Sent from ${from}.`);
} catch (error) {
  // Only a 4xx means that nothing was sent. After anything else, sending again could send it twice.
  if (!(error instanceof APIError && error.status < 500)) console.error('It may have been sent. Look at the conversation.');
  throw error;
}
