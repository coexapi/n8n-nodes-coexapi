import { createHmac, timingSafeEqual } from 'crypto';
import type { IDataObject } from 'n8n-workflow';

export type EventName =
	| 'accountUpdate'
	| 'customerMessage'
	| 'messageStatus'
	| 'other'
	| 'phoneReply'
	| 'templateStatus';

export interface CoexEvent {
	event: EventName;
	simple: IDataObject;
	raw: IDataObject;
}

/** Meta's scheme: HMAC-SHA256 of the raw body, with the webhook secret as the key. */
export function validSignature(rawBody: Buffer, header: unknown, secret: string): boolean {
	const expected = Buffer.from(
		`sha256=${createHmac('sha256', secret).update(rawBody).digest('hex')}`,
	);
	const received = Buffer.from(typeof header === 'string' ? header : '');
	return received.length === expected.length && timingSafeEqual(received, expected);
}

const objects = (value: unknown): IDataObject[] =>
	Array.isArray(value) ? (value as IDataObject[]) : [];

const object = (value: unknown): IDataObject =>
	value && typeof value === 'object' && !Array.isArray(value) ? (value as IDataObject) : {};

/** The words of a message, whatever its type: text, caption, pressed button or emoji. */
function textOf(message: IDataObject): string {
	const interactive = object(message.interactive);
	const content = object(message[String(message.type)]);
	const text =
		object(message.text).body ??
		object(message.button).text ??
		object(interactive.button_reply).title ??
		object(interactive.list_reply).title ??
		object(message.reaction).emoji ??
		content.caption;
	return typeof text === 'string' ? text : '';
}

function simplify(message: IDataObject, customer: unknown, customerName?: unknown): IDataObject {
	const type = String(message.type ?? '');
	const content = object(message[type]);
	const interactive = object(message.interactive);
	const buttonId =
		object(interactive.button_reply).id ??
		object(interactive.list_reply).id ??
		object(message.button).payload;
	const simple: IDataObject = {
		messageId: message.id as string,
		customer: String(customer ?? ''),
		type,
		text: textOf(message),
		timestamp: toIso(message.timestamp),
	};
	if (customerName) simple.customerName = customerName as string;
	if (['audio', 'document', 'image', 'sticker', 'video'].includes(type) && content.id) {
		simple.mediaId = content.id as string;
		simple.mimeType = content.mime_type as string;
		if (content.filename) simple.fileName = content.filename as string;
	}
	if (buttonId) simple.buttonId = buttonId as string;
	const repliedTo = object(message.context).id;
	if (repliedTo) simple.repliedToMessageId = repliedTo as string;
	const original = message.original_message_id ?? content.original_message_id;
	if (original) simple.originalMessageId = original as string;
	return simple;
}

function toIso(timestamp: unknown): string {
	const seconds = Number(timestamp);
	return seconds > 0 ? new Date(seconds * 1000).toISOString() : '';
}

/** One entry per message, status or notice: a single delivery can carry several. */
export function splitEvents(body: IDataObject): CoexEvent[] {
	const events: CoexEvent[] = [];
	for (const entry of objects(body.entry)) {
		for (const change of objects(entry.changes)) {
			const value = object(change.value);
			const add = (event: EventName, simple: IDataObject, raw: IDataObject) =>
				events.push({ event, simple: { event, ...simple }, raw: { event, ...raw } });

			if (change.field === 'messages') {
				const contacts = objects(value.contacts);
				for (const message of objects(value.messages)) {
					const contact =
						contacts.find((c) => c.wa_id === message.from) ??
						(contacts.length === 1 ? contacts[0] : {});
					const name = object(contact.profile).name;
					add('customerMessage', simplify(message, message.from, name), {
						message,
						contact,
						metadata: value.metadata,
					});
				}
				for (const status of objects(value.statuses)) {
					const error = objects(status.errors)[0];
					add(
						'messageStatus',
						{
							messageId: status.id as string,
							customer: String(status.recipient_id ?? ''),
							status: status.status as string,
							timestamp: toIso(status.timestamp),
							...(error
								? {
										errorCode: error.code as number,
										errorMessage: (object(error.error_data).details ??
											error.message ??
											error.title) as string,
									}
								: {}),
						},
						{ status, metadata: value.metadata },
					);
				}
				if (!value.messages && !value.statuses) add('other', { field: 'messages', value }, change);
			} else if (change.field === 'smb_message_echoes') {
				for (const message of objects(value.message_echoes)) {
					add('phoneReply', simplify(message, message.to), { message, metadata: value.metadata });
				}
			} else if (change.field === 'message_template_status_update') {
				add(
					'templateStatus',
					{
						template: value.message_template_name as string,
						language: value.message_template_language as string,
						status: value.event as string,
						reason: value.reason as string,
					},
					change,
				);
			} else if (change.field === 'account_update') {
				const why = object(value.disconnection_info);
				add(
					'accountUpdate',
					{
						status: value.event as string,
						...(why.reason ? { reason: why.reason, initiatedBy: why.initiated_by } : {}),
					},
					change,
				);
			} else {
				add('other', { field: change.field as string, value }, change);
			}
		}
	}
	return events;
}
