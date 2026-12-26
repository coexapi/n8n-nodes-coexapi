import type {
	IDataObject,
	IExecuteFunctions,
	ILoadOptionsFunctions,
	INodeExecutionData,
	INodePropertyOptions,
	INodeType,
	INodeTypeDescription,
} from 'n8n-workflow';
import { NodeConnectionTypes, NodeOperationError } from 'n8n-workflow';
import { sendMessage } from '../../shared/message';
import { coexApiRequest } from '../../shared/transport';

const SENDS = ['send', 'sendButtons', 'sendCustom', 'sendMedia', 'sendTemplate'];

/** Meta returns the templates in pages. */
async function getTemplates(
	this: IExecuteFunctions | ILoadOptionsFunctions,
	limit: number,
	i?: number,
): Promise<IDataObject[]> {
	const templates: IDataObject[] = [];
	let after: string | undefined;
	do {
		const { body } = await coexApiRequest.call(
			this,
			'GET',
			'/message_templates',
			{ qs: { limit: Math.min(limit - templates.length, 100), ...(after ? { after } : {}) } },
			i,
		);
		const page = body as unknown as {
			data?: IDataObject[];
			paging?: { next?: string; cursors?: { after?: string } };
		};
		templates.push(...(page.data ?? []));
		after = page.paging?.next ? page.paging.cursors?.after : undefined;
	} while (after && templates.length < limit);
	return templates.slice(0, limit);
}

export class CoexApi implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'CoexAPI',
		name: 'coexApi',
		icon: { light: 'file:../../icons/coexapi.svg', dark: 'file:../../icons/coexapi.dark.svg' },
		group: ['output'],
		version: 1,
		subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
		description: 'Send WhatsApp messages from a number that stays in the WhatsApp Business app',
		defaults: { name: 'CoexAPI' },
		usableAsTool: true,
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		credentials: [{ name: 'coexApi', required: true }],
		properties: [
			{
				displayName: 'Resource',
				name: 'resource',
				type: 'options',
				noDataExpression: true,
				default: 'message',
				options: [
					{ name: 'Account', value: 'account' },
					{ name: 'Media', value: 'media' },
					{ name: 'Message', value: 'message' },
					{ name: 'Template', value: 'template' },
				],
			},
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['message'] } },
				default: 'send',
				options: [
					{
						name: 'Mark as Read',
						value: 'markAsRead',
						action: 'Mark a message as read',
						description: 'Show the blue ticks to the customer. Not counted as a message.',
					},
					{
						name: 'Send',
						value: 'send',
						action: 'Send a text message',
						description: "Send a text within 24 hours of the customer's last message",
					},
					{
						name: 'Send Buttons',
						value: 'sendButtons',
						action: 'Send a message with buttons',
						description: 'Send a text with up to three reply buttons, within the 24 hours',
					},
					{
						name: 'Send Custom',
						value: 'sendCustom',
						action: 'Send a custom message',
						description: "Send any other message type, in the format of Meta's Cloud API",
					},
					{
						name: 'Send Media',
						value: 'sendMedia',
						action: 'Send a media message',
						description: 'Send an image, a video, an audio or a document, within the 24 hours',
					},
					{
						name: 'Send Template',
						value: 'sendTemplate',
						action: 'Send a template',
						description: 'Send a template approved by Meta. The only way to write first.',
					},
				],
			},
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['media'] } },
				default: 'download',
				options: [
					{
						name: 'Download',
						value: 'download',
						action: 'Download a file',
						description: 'Download a file that a customer sent',
					},
				],
			},
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['template'] } },
				default: 'getAll',
				options: [
					{
						name: 'Get Many',
						value: 'getAll',
						action: 'Get many templates',
						description: 'List the templates of the number and their status',
					},
				],
			},
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['account'] } },
				default: 'get',
				options: [
					{
						name: 'Get',
						value: 'get',
						action: 'Get the account',
						description: 'Read the connection status, the credit and the messages sent',
					},
				],
			},
			{
				displayName: 'To',
				name: 'to',
				type: 'string',
				required: true,
				default: '',
				placeholder: 'e.g. 393330000000',
				description:
					"The customer's number with the country code. In a reply, use the field customer of the CoexAPI Trigger.",
				displayOptions: { show: { resource: ['message'], operation: SENDS } },
			},
			{
				displayName: 'Text',
				name: 'text',
				type: 'string',
				typeOptions: { rows: 3 },
				required: true,
				default: '',
				displayOptions: { show: { resource: ['message'], operation: ['send', 'sendButtons'] } },
			},
			{
				displayName: 'Buttons',
				name: 'buttons',
				type: 'fixedCollection',
				typeOptions: { multipleValues: true, maxValue: 3 },
				placeholder: 'Add Button',
				default: {},
				displayOptions: { show: { resource: ['message'], operation: ['sendButtons'] } },
				options: [
					{
						displayName: 'Button',
						name: 'values',
						values: [
							{
								displayName: 'Title',
								name: 'title',
								type: 'string',
								default: '',
								required: true,
								description: 'What the customer reads, up to 20 characters',
							},
							{
								displayName: 'ID',
								name: 'id',
								type: 'string',
								default: '',
								description:
									'Comes back as buttonId when the customer presses it. If empty, the title is used.',
							},
						],
					},
				],
			},
			{
				displayName: 'Template Name or ID',
				name: 'template',
				type: 'options',
				typeOptions: { loadOptionsMethod: 'getApprovedTemplates' },
				required: true,
				default: '',
				description:
					'Only approved templates are listed. In an expression, write name|language, for example order_shipped|en. Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
				displayOptions: { show: { resource: ['message'], operation: ['sendTemplate'] } },
			},
			{
				displayName: 'Body Values',
				name: 'bodyValues',
				type: 'fixedCollection',
				typeOptions: { multipleValues: true, sortable: true },
				placeholder: 'Add Value',
				default: {},
				description: 'The values for {{1}}, {{2}} and so on in the text of the template, in order',
				displayOptions: { show: { resource: ['message'], operation: ['sendTemplate'] } },
				options: [
					{
						displayName: 'Value',
						name: 'values',
						values: [
							{ displayName: 'Value', name: 'value', type: 'string', default: '' },
							{
								displayName: 'Name',
								name: 'name',
								type: 'string',
								default: '',
								description: 'Only for templates with named values, such as {{first_name}}',
							},
						],
					},
				],
			},
			{
				displayName: 'Media Type',
				name: 'mediaType',
				type: 'options',
				required: true,
				default: 'image',
				displayOptions: { show: { resource: ['message'], operation: ['sendMedia'] } },
				options: [
					{ name: 'Audio', value: 'audio' },
					{ name: 'Document', value: 'document' },
					{ name: 'Image', value: 'image' },
					{ name: 'Sticker', value: 'sticker' },
					{ name: 'Video', value: 'video' },
				],
			},
			{
				displayName: 'File From',
				name: 'mediaSource',
				type: 'options',
				required: true,
				default: 'link',
				displayOptions: { show: { resource: ['message'], operation: ['sendMedia'] } },
				options: [
					{
						name: 'Input Field',
						value: 'binary',
						description: 'A file from a previous node, up to 20 MB',
					},
					{ name: 'Link', value: 'link', description: 'A public https:// address' },
					{ name: 'Media ID', value: 'id', description: 'A file already uploaded' },
				],
			},
			{
				displayName: 'Link',
				name: 'mediaLink',
				type: 'string',
				required: true,
				default: '',
				placeholder: 'e.g. https://example.com/photo.jpg',
				displayOptions: {
					show: { resource: ['message'], operation: ['sendMedia'], mediaSource: ['link'] },
				},
			},
			{
				displayName: 'Input Binary Field',
				name: 'binaryPropertyName',
				type: 'string',
				required: true,
				default: 'data',
				hint: 'The name of the input field that holds the file',
				displayOptions: {
					show: { resource: ['message'], operation: ['sendMedia'], mediaSource: ['binary'] },
				},
			},
			{
				displayName: 'Media ID',
				name: 'mediaId',
				type: 'string',
				required: true,
				default: '',
				displayOptions: {
					show: { resource: ['message'], operation: ['sendMedia'], mediaSource: ['id'] },
				},
			},
			{
				displayName: 'Content',
				name: 'content',
				type: 'json',
				required: true,
				default:
					'{\n  "type": "location",\n  "location": { "latitude": 45.4642, "longitude": 9.19, "name": "Our shop" }\n}',
				description:
					'The message without messaging_product and to. See <a href="https://coexapi.com/docs/messages">the message formats</a>.',
				displayOptions: { show: { resource: ['message'], operation: ['sendCustom'] } },
			},
			{
				displayName: 'Message ID',
				name: 'messageId',
				type: 'string',
				required: true,
				default: '',
				description: 'The field messageId of the CoexAPI Trigger',
				displayOptions: { show: { resource: ['message'], operation: ['markAsRead'] } },
			},
			{
				displayName: 'Options',
				name: 'options',
				type: 'collection',
				placeholder: 'Add option',
				default: {},
				displayOptions: { show: { resource: ['message'], operation: SENDS } },
				options: [
					{
						displayName: 'Caption',
						name: 'caption',
						type: 'string',
						default: '',
						description: 'Text under an image, a video or a document',
						displayOptions: { show: { '/operation': ['sendMedia'] } },
					},
					{
						displayName: 'File Name',
						name: 'fileName',
						type: 'string',
						default: '',
						description: 'The name the customer sees on a document',
						displayOptions: { show: { '/operation': ['sendMedia'] } },
					},
					{
						displayName: 'Link Preview',
						name: 'previewUrl',
						type: 'boolean',
						default: false,
						description: 'Whether to show a preview of the first link in the text',
						displayOptions: { show: { '/operation': ['send'] } },
					},
					{
						displayName: 'Other Components',
						name: 'components',
						type: 'json',
						default: '[]',
						description:
							"Header and button values of the template, in the format of Meta's Cloud API",
						displayOptions: { show: { '/operation': ['sendTemplate'] } },
					},
					{
						displayName: 'Reply To Message ID',
						name: 'replyTo',
						type: 'string',
						default: '',
						description: 'Quotes this message in the chat',
					},
				],
			},
			{
				displayName: 'Media ID',
				name: 'mediaId',
				type: 'string',
				required: true,
				default: '',
				description:
					'The field mediaId of the CoexAPI Trigger. Meta keeps files for a limited time: download them when they arrive.',
				displayOptions: { show: { resource: ['media'] } },
			},
			{
				displayName: 'Put Output File in Field',
				name: 'binaryPropertyName',
				type: 'string',
				required: true,
				default: 'data',
				hint: 'The name of the output field that will hold the file',
				displayOptions: { show: { resource: ['media'] } },
			},
			{
				displayName: 'Return All',
				name: 'returnAll',
				type: 'boolean',
				default: false,
				description: 'Whether to return all results or only up to a given limit',
				displayOptions: { show: { resource: ['template'] } },
			},
			{
				displayName: 'Limit',
				name: 'limit',
				type: 'number',
				typeOptions: { minValue: 1 },
				default: 50,
				description: 'Max number of results to return',
				displayOptions: { show: { resource: ['template'], returnAll: [false] } },
			},
		],
	};

	methods = {
		loadOptions: {
			async getApprovedTemplates(this: ILoadOptionsFunctions): Promise<INodePropertyOptions[]> {
				return (await getTemplates.call(this, 1000))
					.filter(({ status }) => status === 'APPROVED')
					.map(({ name, language, components }) => ({
						name: `${String(name)} (${String(language)})`,
						value: `${String(name)}|${String(language)}`,
						description: ((components as IDataObject[] | undefined) ?? []).find(
							({ type }) => type === 'BODY',
						)?.text as string | undefined,
					}));
			},
		},
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const items = this.getInputData();
		const output: INodeExecutionData[] = [];

		for (let i = 0; i < items.length; i++) {
			try {
				const resource = this.getNodeParameter('resource', i) as string;
				const operation = this.getNodeParameter('operation', i) as string;

				if (resource === 'media') {
					const id = encodeURIComponent((this.getNodeParameter('mediaId', i) as string).trim());
					const property = this.getNodeParameter('binaryPropertyName', i) as string;
					const info = (await coexApiRequest.call(this, 'GET', `/media/${id}`, {}, i))
						.body as IDataObject;
					const file = await coexApiRequest.call(
						this,
						'GET',
						`/media/${id}/download`,
						{ json: false, encoding: 'arraybuffer' },
						i,
					);
					const mimeType = (info.mime_type ?? file.headers['content-type']) as string | undefined;
					const binary = await this.helpers.prepareBinaryData(
						Buffer.from(file.body as unknown as ArrayBuffer),
						undefined,
						mimeType?.split(';')[0],
					);
					// Meta gives no file name here: without one, sending the file on would lose its type.
					if (!binary.fileName && binary.fileExtension) {
						binary.fileName = `${info.id}.${binary.fileExtension}`;
					}
					output.push({
						json: { mediaId: info.id, mimeType, fileSize: info.file_size },
						binary: { [property]: binary },
						pairedItem: { item: i },
					});
					continue;
				}

				let result: IDataObject | IDataObject[];
				if (resource === 'account') {
					result = (await coexApiRequest.call(this, 'GET', '/account', {}, i)).body as IDataObject;
				} else if (resource === 'template') {
					const all = this.getNodeParameter('returnAll', i) as boolean;
					const limit = all ? Infinity : (this.getNodeParameter('limit', i) as number);
					result = await getTemplates.call(this, limit, i);
				} else if (operation === 'markAsRead') {
					const messageId = this.getNodeParameter('messageId', i) as string;
					await coexApiRequest.call(
						this,
						'POST',
						'/messages',
						{
							body: { messaging_product: 'whatsapp', status: 'read', message_id: messageId },
						},
						i,
					);
					result = { success: true, messageId };
				} else {
					result = await sendMessage.call(this, operation, i);
				}
				output.push(
					...this.helpers.constructExecutionMetaData(this.helpers.returnJsonArray(result), {
						itemData: { item: i },
					}),
				);
			} catch (error) {
				if (!this.continueOnFail()) {
					// An error that already belongs to a node is kept as it is.
					throw new NodeOperationError(this.getNode(), error as Error, { itemIndex: i });
				}
				output.push({
					json: { error: (error as Error).message },
					error,
					pairedItem: { item: i },
				});
			}
		}
		return [output];
	}
}
