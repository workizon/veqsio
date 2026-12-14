import type { IAuthenticateGeneric, ICredentialTestRequest, ICredentialType, INodeProperties } from 'n8n-workflow';

export class VeqsioApi implements ICredentialType {
	name = 'veqsioApi';

	displayName = 'Veqsio API';

	documentationUrl = 'https://veqsio.com/docs/';

	properties: INodeProperties[] = [
		{
			displayName: 'Base URL',
			name: 'baseUrl',
			type: 'string',
			default: '',
			placeholder: 'https://veqsio.example.com',
			description: 'Address of your Veqsio instance, without a trailing slash',
			required: true,
		},
		{
			displayName: 'Personal Access Token',
			name: 'accessToken',
			type: 'string',
			typeOptions: { password: true },
			default: '',
			description:
				'Profile, Tokens. The issue node needs read:issues and write:issues; the trigger registers a webhook, which needs an administrator token with the admin scope',
			required: true,
		},
	];

	authenticate: IAuthenticateGeneric = {
		type: 'generic',
		properties: {
			headers: {
				Authorization: '=Bearer {{$credentials.accessToken}}',
			},
		},
	};

	test: ICredentialTestRequest = {
		request: {
			baseURL: '={{$credentials.baseUrl}}',
			url: '/rest/api/2/myself',
		},
	};
}
