import type {
	IAuthenticateGeneric,
	Icon,
	ICredentialTestRequest,
	ICredentialType,
	INodeProperties,
} from 'n8n-workflow';

export class CoexApi implements ICredentialType {
	name = 'coexApi';

	displayName = 'CoexAPI API';

	icon: Icon = { light: 'file:../icons/coexapi.svg', dark: 'file:../icons/coexapi.dark.svg' };

	documentationUrl = 'https://coexapi.com/docs/n8n';

	properties: INodeProperties[] = [
		{
			displayName: 'API Key',
			name: 'apiKey',
			type: 'string',
			typeOptions: { password: true },
			default: '',
			required: true,
			placeholder: 'cx_live_... or cx_test_...',
			description:
				'The key of your number, shown when you connect it at coexapi.com/connect. To try without a number, create a test key at coexapi.com/sandbox: test keys never send real messages.',
		},
	];

	authenticate: IAuthenticateGeneric = {
		type: 'generic',
		properties: {
			headers: {
				Authorization: '=Bearer {{$credentials.apiKey.trim()}}',
			},
		},
	};

	// A test key works only on the test address, a live key only on the live one.
	test: ICredentialTestRequest = {
		request: {
			baseURL:
				'=https://pirdnhgbhkzzdgawpyvx.supabase.co/functions/v1/{{$credentials.apiKey.trim().startsWith("cx_test_") ? "coexapi-sandbox" : "coexapi"}}/v1',
			url: '/account',
			method: 'GET',
		},
	};
}
