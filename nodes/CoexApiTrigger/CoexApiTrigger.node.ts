import type {
	IDataObject,
	IHookFunctions,
	INodeType,
	INodeTypeDescription,
	IWebhookFunctions,
	IWebhookResponseData,
} from 'n8n-workflow';
import { NodeConnectionTypes, NodeOperationError } from 'n8n-workflow';
import { splitEvents, validSignature } from '../../shared/events';
import { coexApiRequest } from '../../shared/transport';

interface WebhookSettings {
	url: string | null;
	secret: string | null;
}

async function readWebhook(this: IHookFunctions | IWebhookFunctions): Promise<WebhookSettings> {
	return (await coexApiRequest.call(this, 'GET', '/webhook')).body as unknown as WebhookSettings;
}

/** The test and the production address of one node differ, but both end with its webhook ID. */
function isOwn(this: IHookFunctions, url: string): boolean {
	const id = this.getNode().webhookId;
	return url === this.getNodeWebhookUrl('default') || (!!id && url.includes(`/${id}/`));
}

export class CoexApiTrigger implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'CoexAPI Trigger',
		name: 'coexApiTrigger',
		icon: { light: 'file:../../icons/coexapi.svg', dark: 'file:../../icons/coexapi.dark.svg' },
		group: ['trigger'],
		version: 1,
		subtitle: '={{$parameter["events"].join(", ")}}',
		description:
			'Starts when a customer writes on WhatsApp, or when someone answers from the phone app',
		defaults: { name: 'CoexAPI Trigger' },
		inputs: [],
		outputs: [NodeConnectionTypes.Main],
		credentials: [{ name: 'coexApi', required: true }],
		webhooks: [
			{ name: 'default', httpMethod: 'POST', responseMode: 'onReceived', path: 'webhook' },
		],
		properties: [
			{
				displayName:
					'A number sends its events to one address only. Use one CoexAPI Trigger per number, and pass the events on to other workflows from there.',
				name: 'oneAddressNotice',
				type: 'notice',
				default: '',
			},
			{
				displayName: 'Events',
				name: 'events',
				type: 'multiOptions',
				required: true,
				default: ['customerMessage'],
				description: 'What starts the workflow',
				options: [
					{
						name: 'Account Update',
						value: 'accountUpdate',
						description: 'The number was disconnected or connected again, or Meta restricted it',
					},
					{
						name: 'Customer Message',
						value: 'customerMessage',
						description: 'A customer wrote to your number',
					},
					{
						name: 'Message Status',
						value: 'messageStatus',
						description: 'A message sent through the API was sent, delivered, read or failed',
					},
					{
						name: 'Other',
						value: 'other',
						description: 'Contacts, chat history and events that Meta may add',
					},
					{
						name: 'Reply From Phone',
						value: 'phoneReply',
						description:
							'Someone on your team wrote to a customer from the WhatsApp Business app. Use it to pause automatic replies in that chat.',
					},
					{
						name: 'Template Status',
						value: 'templateStatus',
						description: 'Meta approved, rejected or paused a template',
					},
				],
			},
			{
				displayName: 'Simplify',
				name: 'simple',
				type: 'boolean',
				default: true,
				description:
					'Whether to return a simplified version of the response instead of the raw data',
			},
			{
				displayName: 'Options',
				name: 'options',
				type: 'collection',
				placeholder: 'Add option',
				default: {},
				options: [
					{
						displayName: 'Include Test Events',
						name: 'includeTestEvents',
						type: 'boolean',
						default: false,
						description:
							'Whether the sample events of POST /webhook/test start the workflow. They are not real messages: do not reply to them.',
					},
					{
						displayName: 'Replace Existing Address',
						name: 'replaceExisting',
						type: 'boolean',
						default: false,
						description:
							'Whether to take over a number that already sends its events somewhere else. The other software stops receiving messages.',
					},
				],
			},
		],
	};

	webhookMethods = {
		default: {
			async checkExists(this: IHookFunctions): Promise<boolean> {
				const current = await readWebhook.call(this);
				if (current.url !== this.getNodeWebhookUrl('default')) return false;
				this.getWorkflowStaticData('node').secret = current.secret as string;
				return true;
			},

			async create(this: IHookFunctions): Promise<boolean> {
				const url = this.getNodeWebhookUrl('default') as string;
				if (!url.startsWith('https://')) {
					throw new NodeOperationError(
						this.getNode(),
						'CoexAPI can only reach a public https:// address',
						{
							description: `This n8n uses ${url}. On a self-hosted n8n, set WEBHOOK_URL to its public address.`,
						},
					);
				}
				const options = this.getNodeParameter('options', {}) as IDataObject;
				const current = await readWebhook.call(this);
				if (current.url && !isOwn.call(this, current.url) && options.replaceExisting !== true) {
					throw new NodeOperationError(
						this.getNode(),
						'This number already sends its events to another address',
						{
							description: `The address is on ${new URL(current.url).host}. If nothing there needs the messages any more, turn on the option 'Replace Existing Address'.`,
						},
					);
				}
				const saved = (await coexApiRequest.call(this, 'PUT', '/webhook', { body: { url } }))
					.body as unknown as WebhookSettings;
				const data = this.getWorkflowStaticData('node');
				data.secret = saved.secret as string;
				// "Listen for test event" only borrows the number: the address it had comes back at the end.
				if (this.getMode() === 'manual' && current.url && current.url !== url) {
					data.previousUrl = current.url;
				} else {
					delete data.previousUrl;
				}
				return true;
			},

			async delete(this: IHookFunctions): Promise<boolean> {
				const data = this.getWorkflowStaticData('node');
				const previousUrl = data.previousUrl as string | undefined;
				const current = await readWebhook.call(this);
				// Another software may have taken the number over in the meantime: leave its address alone.
				if (current.url === this.getNodeWebhookUrl('default')) {
					if (previousUrl) {
						await coexApiRequest.call(this, 'PUT', '/webhook', { body: { url: previousUrl } });
					} else {
						await coexApiRequest.call(this, 'DELETE', '/webhook');
					}
				}
				delete data.previousUrl;
				delete data.secret;
				delete data.secretReadAt;
				return true;
			},
		},
	};

	async webhook(this: IWebhookFunctions): Promise<IWebhookResponseData> {
		const request = this.getRequestObject();
		const headers = this.getHeaderData() as IDataObject;
		const data = this.getWorkflowStaticData('node');
		const signature = headers['x-hub-signature-256'];
		const rawBody = request.rawBody ?? Buffer.from('');

		let valid = !!data.secret && validSignature(rawBody, signature, data.secret as string);
		// The secret may have been changed elsewhere: read it again, at most every ten seconds.
		if (!valid && signature && Date.now() - Number(data.secretReadAt ?? 0) > 10_000) {
			data.secretReadAt = Date.now();
			const { secret } = await readWebhook.call(this);
			if (secret) {
				data.secret = secret;
				valid = validSignature(rawBody, signature, secret);
			}
		}
		if (!valid) {
			this.getResponseObject().status(401).json({ error: 'Invalid signature' });
			return { noWebhookResponse: true };
		}

		const ignored: IWebhookResponseData = { webhookResponse: { received: true } };
		const options = this.getNodeParameter('options', {}) as IDataObject;
		if (headers['x-coexapi-test'] === '1' && options.includeTestEvents !== true) return ignored;

		const wanted = this.getNodeParameter('events', []) as string[];
		const simple = this.getNodeParameter('simple', true) as boolean;
		const items = splitEvents(this.getBodyData())
			.filter(({ event }) => wanted.includes(event))
			.map((event) => (simple ? event.simple : event.raw));
		if (items.length === 0) return ignored;
		return { workflowData: [this.helpers.returnJsonArray(items)] };
	}
}
