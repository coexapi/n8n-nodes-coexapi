const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createHmac } = require('node:crypto');
const { splitEvents, validSignature } = require('../dist/shared/events.js');
const { cleanPhone, multipart } = require('../dist/shared/message.js');
const { apiBase, readError } = require('../dist/shared/transport.js');

const delivery = (field, value) => ({ entry: [{ changes: [{ field, value }] }] });
const simple = (field, value) => splitEvents(delivery(field, value)).map((e) => e.simple);

test('a signature is valid only for the same body and secret', () => {
	const body = Buffer.from('{"a":"è"}');
	const sign = (secret) => `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;
	assert.equal(validSignature(body, sign('s'), 's'), true);
	assert.equal(validSignature(body, sign('x'), 's'), false);
	assert.equal(validSignature(Buffer.from('{}'), sign('s'), 's'), false);
	assert.equal(validSignature(body, undefined, 's'), false);
	assert.equal(validSignature(body, 'sha256=é', 's'), false);
});

test('a customer message carries the name, the text and the time', () => {
	assert.deepEqual(
		simple('messages', {
			contacts: [{ profile: { name: 'Anna' }, wa_id: '39333' }],
			messages: [
				{ from: '39333', id: 'w1', timestamp: '1795000000', type: 'text', text: { body: 'Hi' } },
			],
		}),
		[
			{
				event: 'customerMessage',
				messageId: 'w1',
				customer: '39333',
				type: 'text',
				text: 'Hi',
				timestamp: '2026-11-18T11:06:40.000Z',
				customerName: 'Anna',
			},
		],
	);
});

test('captions, buttons, lists and reactions all end up in text', () => {
	const events = simple('messages', {
		messages: [
			{
				type: 'image',
				image: { id: '9', mime_type: 'image/jpeg', caption: 'Broken' },
				context: { id: 'w0' },
			},
			{ type: 'interactive', interactive: { button_reply: { id: 'y', title: 'Yes' } } },
			{ type: 'interactive', interactive: { list_reply: { id: 'l', title: 'Large' } } },
			{ type: 'button', button: { payload: 'p', text: 'Confirm' } },
			{ type: 'reaction', reaction: { emoji: '👍' } },
			{ type: 'unsupported', errors: [{ code: 131051 }] },
		],
	});
	assert.deepEqual(
		events.map((e) => e.text),
		['Broken', 'Yes', 'Large', 'Confirm', '👍', ''],
	);
	assert.equal(events[0].mediaId, '9');
	assert.equal(events[0].repliedToMessageId, 'w0');
	assert.deepEqual(
		events.slice(1, 4).map((e) => e.buttonId),
		['y', 'l', 'p'],
	);
});

test('in a reply from the phone the customer is the recipient', () => {
	const [event] = simple('smb_message_echoes', {
		message_echoes: [{ from: '39351', to: '39333', id: 'w2', type: 'text', text: { body: 'Me' } }],
	});
	assert.equal(event.event, 'phoneReply');
	assert.equal(event.customer, '39333');
});

test('one delivery can carry statuses, notices and unknown events', () => {
	const events = splitEvents({
		entry: [
			{
				changes: [
					{
						field: 'messages',
						value: {
							statuses: [
								{ id: 'a', status: 'sent', recipient_id: '1' },
								{
									id: 'b',
									status: 'failed',
									recipient_id: '1',
									errors: [{ code: 131047, title: 'T', error_data: { details: 'D' } }],
								},
							],
						},
					},
					{
						field: 'message_template_status_update',
						value: {
							event: 'APPROVED',
							message_template_name: 'n',
							message_template_language: 'en',
						},
					},
					{
						field: 'account_update',
						value: {
							event: 'PARTNER_REMOVED',
							disconnection_info: { reason: 'PRIMARY_INACTIVITY', initiated_by: 'SYSTEM' },
						},
					},
					{ field: 'something_new', value: { x: 1 } },
				],
			},
		],
	});
	assert.deepEqual(
		events.map((e) => e.event),
		['messageStatus', 'messageStatus', 'templateStatus', 'accountUpdate', 'other'],
	);
	assert.equal(events[1].simple.errorMessage, 'D');
	assert.equal(events[3].simple.reason, 'PRIMARY_INACTIVITY');
	assert.deepEqual(events[4].simple.value, { x: 1 });
});

test('strange bodies give no events and no error', () => {
	for (const body of [{}, { entry: null }, { entry: [{}] }, { entry: [{ changes: 'x' }] }]) {
		assert.deepEqual(splitEvents(body), []);
	}
});

test('phone numbers lose everything but the digits', () => {
	assert.equal(cleanPhone('+39 333 000-0000'), '393330000000');
	assert.equal(cleanPhone('0039 333 0000000'), '393330000000');
	assert.equal(cleanPhone(393330000000), '393330000000');
});

test('a test key goes to the test address, any other key to the live one', () => {
	assert.match(apiBase(' cx_test_1'), /\/coexapi-sandbox\/v1$/);
	assert.match(apiBase('cx_live_1'), /\/coexapi\/v1$/);
});

test('the reason of an error comes first', () => {
	const meta = readError(
		{ error: { code: 131047, message: 'Re-engagement', error_data: { details: 'Too late' } } },
		400,
	);
	assert.equal(meta.message, 'Too late');
	assert.match(meta.description, /Send Template/);
	assert.match(readError('<html>', 502).message, /502/);
});

test('an upload keeps the bytes and cannot be broken by the file name', () => {
	const { body } = multipart(Buffer.from([0, 255]), 'a"\r\nX: 1.pdf', 'application/pdf');
	assert.ok(body.includes(Buffer.from([13, 10, 13, 10, 0, 255, 13, 10])));
	assert.ok(body.includes('filename="a___X: 1.pdf"'));
});
