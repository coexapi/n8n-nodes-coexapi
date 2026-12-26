import { randomBytes } from 'crypto';
import type { IDataObject, IExecuteFunctions } from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';
import { coexApiRequest } from './transport';

/** Meta wants the country code and digits only: +39 333 000 0000 and 0039... become 39... */
export function cleanPhone(value: unknown): string {
	return String(value ?? '')
		.replace(/\D/g, '')
		.replace(/^00/, '');
}

function recipient(this: IExecuteFunctions, i: number): string {
	const phone = cleanPhone(this.getNodeParameter('to', i));
	if (phone.length < 8 || phone.length > 15) {
		throw new NodeOperationError(this.getNode(), 'The phone number is not valid', {
			itemIndex: i,
			description: 'Write it with the country code, for example 393330000000.',
		});
	}
	return phone;
}

function parseJson(this: IExecuteFunctions, name: string, i: number, fallback?: string): unknown {
	const value = this.getNodeParameter(name, i, fallback);
	if (typeof value !== 'string') return value;
	try {
		return JSON.parse(value);
	} catch {
		throw new NodeOperationError(this.getNode(), 'The JSON is not valid', { itemIndex: i });
	}
}

function textContent(this: IExecuteFunctions, i: number): IDataObject {
	return {
		type: 'text',
		text: {
			body: this.getNodeParameter('text', i) as string,
			preview_url: this.getNodeParameter('options.previewUrl', i, false) as boolean,
		},
	};
}

function templateContent(this: IExecuteFunctions, i: number): IDataObject {
	const chosen = this.getNodeParameter('template', i) as string;
	const separator = chosen.lastIndexOf('|');
	if (separator < 1 || separator === chosen.length - 1) {
		throw new NodeOperationError(this.getNode(), 'The template needs a name and a language', {
			itemIndex: i,
			description: 'Choose it from the list, or write name|language, for example order_shipped|en.',
		});
	}
	const values = this.getNodeParameter('bodyValues.values', i, []) as Array<{
		name?: string;
		value: string;
	}>;
	const extra = parseJson.call(this, 'options.components', i, '[]') as IDataObject[] | undefined;
	const components: IDataObject[] = Array.isArray(extra) ? [...extra] : [];
	if (values.length > 0) {
		components.push({
			type: 'body',
			parameters: values.map(({ name, value }) => ({
				type: 'text',
				...(name ? { parameter_name: name } : {}),
				text: String(value),
			})),
		});
	}
	return {
		type: 'template',
		template: {
			name: chosen.slice(0, separator),
			language: { code: chosen.slice(separator + 1) },
			...(components.length > 0 ? { components } : {}),
		},
	};
}

/** A multipart body with a known length: CoexAPI refuses uploads without Content-Length. */
export function multipart(file: Buffer, fileName: string, mimeType: string) {
	const boundary = `coexapi-${randomBytes(12).toString('hex')}`;
	const field = (name: string, value: string) =>
		`--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`;
	const safeName = fileName.replace(/["\r\n\\]/g, '_');
	const body = Buffer.concat([
		Buffer.from(field('messaging_product', 'whatsapp') + field('type', mimeType)),
		Buffer.from(
			`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${safeName}"\r\nContent-Type: ${mimeType}\r\n\r\n`,
		),
		file,
		Buffer.from(`\r\n--${boundary}--\r\n`),
	]);
	return { body, contentType: `multipart/form-data; boundary=${boundary}` };
}

async function mediaContent(this: IExecuteFunctions, i: number): Promise<IDataObject> {
	const type = this.getNodeParameter('mediaType', i) as string;
	const source = this.getNodeParameter('mediaSource', i) as string;
	const media: IDataObject = {};
	let fileName = this.getNodeParameter('options.fileName', i, '') as string;

	if (source === 'link') {
		media.link = this.getNodeParameter('mediaLink', i) as string;
	} else if (source === 'id') {
		media.id = this.getNodeParameter('mediaId', i) as string;
	} else {
		const property = this.getNodeParameter('binaryPropertyName', i) as string;
		const info = this.helpers.assertBinaryData(i, property);
		const file = await this.helpers.getBinaryDataBuffer(i, property);
		fileName = fileName || info.fileName || 'file';
		const { body, contentType } = multipart(file, fileName, info.mimeType);
		const uploaded = await coexApiRequest.call(
			this,
			'POST',
			'/media',
			{
				body,
				json: false,
				headers: { 'content-type': contentType, 'content-length': String(body.length) },
			},
			i,
		);
		const answer = (
			typeof uploaded.body === 'string' ? JSON.parse(uploaded.body) : uploaded.body
		) as IDataObject;
		media.id = answer.id;
	}
	const caption = this.getNodeParameter('options.caption', i, '') as string;
	if (caption && type !== 'audio' && type !== 'sticker') media.caption = caption;
	if (type === 'document' && fileName) media.filename = fileName;
	return { type, [type]: media };
}

function buttonsContent(this: IExecuteFunctions, i: number): IDataObject {
	const buttons = this.getNodeParameter('buttons.values', i, []) as Array<{
		id?: string;
		title: string;
	}>;
	if (buttons.length < 1 || buttons.length > 3) {
		throw new NodeOperationError(this.getNode(), 'Add one to three buttons', { itemIndex: i });
	}
	return {
		type: 'interactive',
		interactive: {
			type: 'button',
			body: { text: this.getNodeParameter('text', i) as string },
			action: {
				buttons: buttons.map(({ id, title }) => ({
					type: 'reply',
					reply: { id: id || title, title },
				})),
			},
		},
	};
}

/** Sends one message and returns its id. Meta's answer means accepted, not delivered. */
export async function sendMessage(
	this: IExecuteFunctions,
	operation: string,
	i: number,
): Promise<IDataObject> {
	let content: IDataObject;
	if (operation === 'send') content = textContent.call(this, i);
	else if (operation === 'sendTemplate') content = templateContent.call(this, i);
	else if (operation === 'sendButtons') content = buttonsContent.call(this, i);
	else if (operation === 'sendCustom') content = parseJson.call(this, 'content', i) as IDataObject;
	else content = await mediaContent.call(this, i);

	const replyTo = this.getNodeParameter('options.replyTo', i, '') as string;
	const response = await coexApiRequest.call(
		this,
		'POST',
		'/messages',
		{
			body: {
				messaging_product: 'whatsapp',
				...content,
				to: recipient.call(this, i),
				...(replyTo ? { context: { message_id: replyTo } } : {}),
			},
		},
		i,
	);
	const answer = response.body as unknown as {
		messages?: Array<{ id: string }>;
		contacts?: Array<{ wa_id: string }>;
	};
	return {
		messageId: answer.messages?.[0]?.id ?? '',
		customer: answer.contacts?.[0]?.wa_id ?? '',
	};
}
