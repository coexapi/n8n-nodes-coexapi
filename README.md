# CoexAPI for n8n

WhatsApp in your n8n workflows, on the number you already use in the WhatsApp Business app. You keep answering from the phone; n8n reads and sends messages on the same number.

[CoexAPI](https://coexapi.com) connects a WhatsApp Business app number to Meta's WhatsApp Cloud API (coexistence). It is operated by Igineo S.r.l. (Italy), a Meta Tech Provider.

- [Installation](#installation)
- [Credentials](#credentials)
- [CoexAPI Trigger](#coexapi-trigger)
- [CoexAPI](#coexapi)
- [Example workflow](#example-workflow)
- [Price](#price)
- [Good to know](#good-to-know)

## Installation

In n8n open **Settings**, **Community nodes**, **Install**, and enter `@coexapi/n8n-nodes-coexapi`. More in n8n's [installation guide](https://docs.n8n.io/integrations/community-nodes/installation/).

## Credentials

The credential has one field, the API key.

| Key | Where you get it | What it does |
| --- | --- | --- |
| `cx_test_...` | [coexapi.com/sandbox](https://coexapi.com/sandbox), no sign-up | Simulates everything. No message reaches a real phone |
| `cx_live_...` | [coexapi.com/connect](https://coexapi.com/connect), when you connect your number | Works on your number |

Build with a test key, then put the live key in the same credential. The nodes choose the right address from the key.

## CoexAPI Trigger

Starts the workflow when something happens on your number.

| Event | When |
| --- | --- |
| Customer Message | A customer writes to you |
| Reply From Phone | Someone on your team writes from the WhatsApp Business app |
| Message Status | A message sent through the API was sent, delivered, read or failed |
| Template Status | Meta approved, rejected or paused a template |
| Account Update | The number was disconnected or connected again, or Meta restricted it |
| Other | Contacts, chat history and events that Meta may add |

With **Simplify** on, each item has the same few fields:

```json
{
  "event": "customerMessage",
  "messageId": "wamid.XXXX",
  "customer": "393330000000",
  "customerName": "Anna",
  "type": "text",
  "text": "Is my order ready?",
  "timestamp": "2026-12-24T10:15:00.000Z"
}
```

Files add `mediaId`, `mimeType` and `fileName`; pressed buttons add `buttonId`. In **Reply From Phone**, `customer` is the person your team wrote to.

The trigger registers its address with CoexAPI when you publish the workflow, and checks the signature of every event.

**One address per number.** A number sends its events to one address. If yours already sends them to other software, the trigger refuses to start instead of cutting that software off. To move the number to n8n, turn on the option **Replace Existing Address**.

**Listen for test event** borrows the number while it listens. The address it had before comes back at the end. In those two minutes your published workflow does not receive events, so prefer a test key.

## CoexAPI

| Resource | Operations |
| --- | --- |
| Message | Send, Send Template, Send Media, Send Buttons, Send Custom, Mark as Read |
| Media | Download |
| Template | Get Many |
| Account | Get |

- **To** takes the number with the country code: `393330000000` or `+39 333 000 0000`.
- **Send**, **Send Media** and **Send Buttons** work within 24 hours of the customer's last message. After that, or to write first, use **Send Template**.
- A message id means that Meta accepted the message, not that it arrived. To know, use the event **Message Status**.
- The node can be a tool of an AI Agent.

## Example workflow

[`examples/reply-and-step-aside.json`](examples/reply-and-step-aside.json) replies to every customer and goes quiet for two hours in a chat where a person answered from the phone. Import it with **Import from File**.

To try it with a test key, publish the workflow, then simulate a customer:

```bash
curl -X POST https://pirdnhgbhkzzdgawpyvx.supabase.co/functions/v1/coexapi-sandbox/v1/simulate \
  -H "Authorization: Bearer <your cx_test_ key>" -H "Content-Type: application/json" \
  -d '{"event": "customer_message", "customer": "393330000000", "text": "Is my order ready?"}'
```

With `"event": "phone_reply"` you simulate an answer from the phone.

## Price

€0.003 per message sent through the API, never more than €39 a month per number. The first 200 messages of each number are free, with no card. Received messages are free. You pay Meta's own message fees directly to Meta.

## Good to know

- Your n8n must have a public `https://` address to receive events. On a self-hosted n8n, set `WEBHOOK_URL`.
- An event that n8n misses is sent again for up to 3 days, so it can arrive late or twice. If a second reply would be a problem, add a **Remove Duplicates** node on `messageId`.
- No group chats and no calls: Meta does not offer them on numbers that also use the phone app.
- Open the WhatsApp Business app at least every 14 days, or Meta disconnects the number.
- Uploads: 20 MB at most.

## Support

Write to info@igineo.com or open an [issue](https://github.com/coexapi/n8n-nodes-coexapi/issues). Documentation: [coexapi.com/docs](https://coexapi.com/docs).

## License

[MIT](LICENSE)
