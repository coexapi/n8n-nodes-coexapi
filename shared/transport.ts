import type {
	IDataObject,
	IExecuteFunctions,
	IHookFunctions,
	IHttpRequestMethods,
	IHttpRequestOptions,
	ILoadOptionsFunctions,
	IN8nHttpFullResponse,
	IWebhookFunctions,
	JsonObject,
} from 'n8n-workflow';
import { NodeApiError } from 'n8n-workflow';

type Context = IExecuteFunctions | IHookFunctions | ILoadOptionsFunctions | IWebhookFunctions;

const HOST = 'https://pirdnhgbhkzzdgawpyvx.supabase.co/functions/v1';

/** A test key works only on the test address, a live key only on the live one. */
export function apiBase(apiKey: string): string {
	return `${HOST}/${apiKey.trim().startsWith('cx_test_') ? 'coexapi-sandbox' : 'coexapi'}/v1`;
}

const HINTS: Record<string, string> = {
	invalid_key:
		'Check the key in the credential. A key stops working when the number is connected again or a new key is created at coexapi.com/account.',
	insufficient_credit: 'Top up at coexapi.com/account. Receiving messages keeps working.',
	number_disconnected: 'Connect the number again at coexapi.com/connect.',
	not_in_sandbox: 'Use a live key (cx_live_...) for this operation.',
	'131047':
		'More than 24 hours have passed since the customer last wrote. Use the operation Send Template.',
};

/** Reads both CoexAPI's own errors and Meta's, which arrive unchanged. */
export function readError(body: unknown, status: number): { message: string; description: string } {
	const error = ((body as IDataObject | undefined)?.error ?? {}) as IDataObject;
	const details = (error.error_data as IDataObject | undefined)?.details;
	const code = String(error.code ?? '');
	return {
		// Meta's message is often just "Invalid parameter": the reason is in the details.
		message: String(details ?? error.message ?? `CoexAPI answered with status ${status}`),
		description: [details ? error.message : '', HINTS[code]].filter(Boolean).join(' '),
	};
}

export async function coexApiRequest(
	this: Context,
	method: IHttpRequestMethods,
	path: string,
	options: Partial<IHttpRequestOptions> = {},
	itemIndex?: number,
): Promise<IN8nHttpFullResponse> {
	const { apiKey } = await this.getCredentials<{ apiKey: string }>('coexApi', itemIndex);
	const response = (await this.helpers.httpRequestWithAuthentication.call(this, 'coexApi', {
		method,
		url: `${apiBase(apiKey)}${path}`,
		json: true,
		...options,
		// Keeps the calls in the EU, also when n8n runs elsewhere.
		headers: { 'x-region': 'eu-central-1', ...options.headers },
		returnFullResponse: true,
		ignoreHttpStatusErrors: true,
	})) as IN8nHttpFullResponse;

	if (response.statusCode >= 400) {
		const { message, description } = readError(response.body, response.statusCode);
		throw new NodeApiError(this.getNode(), (response.body ?? {}) as JsonObject, {
			message,
			description,
			httpCode: String(response.statusCode),
			itemIndex,
		});
	}
	return response;
}
