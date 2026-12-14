import { createHmac, randomBytes, timingSafeEqual } from 'crypto';
import type {
	IDataObject,
	IHookFunctions,
	ILoadOptionsFunctions,
	INodePropertyOptions,
	INodeType,
	INodeTypeDescription,
	IWebhookFunctions,
	IWebhookResponseData,
} from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';
import { veqsioRequest } from '../Veqsio/GenericFunctions';

/** Signature header value for a body: `sha256=` + hex HMAC-SHA256 with the webhook secret. */
export function expectedSignature(secret: string, rawBody: Buffer | string): string {
	return 'sha256=' + createHmac('sha256', secret).update(rawBody).digest('hex');
}

/** Constant-time comparison; false for a missing or malformed header. */
export function signatureMatches(secret: string, rawBody: Buffer | string, header: unknown): boolean {
	if (typeof header !== 'string') return false;
	const a = Buffer.from(expectedSignature(secret, rawBody));
	const b = Buffer.from(header);
	return a.length === b.length && timingSafeEqual(a, b);
}

export class VeqsioTrigger implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Veqsio Trigger',
		name: 'veqsioTrigger',
		icon: 'file:veqsio.svg',
		group: ['trigger'],
		version: 1,
		subtitle: '={{$parameter["events"].join(", ")}}',
		description: 'Starts a workflow when something happens in a Veqsio project (outgoing webhook)',
		defaults: { name: 'Veqsio Trigger' },
		inputs: [],
		outputs: ['main'],
		credentials: [{ name: 'veqsioApi', required: true }],
		webhooks: [
			{
				name: 'default',
				httpMethod: 'POST',
				responseMode: 'onReceived',
				path: 'webhook',
			},
		],
		properties: [
			{
				displayName:
					'Registering a webhook needs an administrator token with the admin scope. A webhook belongs to one project and only receives that project\'s events.',
				name: 'notice',
				type: 'notice',
				default: '',
			},
			{
				displayName: 'Project Name or ID',
				name: 'projectId',
				type: 'options',
				typeOptions: { loadOptionsMethod: 'getProjects' },
				required: true,
				default: '',
				description:
					'Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>',
			},
			{
				displayName: 'Events',
				name: 'events',
				type: 'multiOptions',
				required: true,
				default: ['issue.created'],
				options: [
					{ name: 'Approval Decided', value: 'approval.decided' },
					{ name: 'Approval Requested', value: 'approval.requested' },
					{ name: 'Comment Added', value: 'comment.added' },
					{ name: 'Incident Major', value: 'incident.major' },
					{ name: 'Issue Created', value: 'issue.created' },
					{ name: 'Issue Transitioned', value: 'issue.transitioned' },
					{ name: 'Issue Updated', value: 'issue.updated' },
					{ name: 'SLA Breached', value: 'sla.breached' },
					{ name: 'SLA Warning', value: 'sla.warning' },
					{ name: 'Sprint Closed', value: 'sprint.closed' },
					{ name: 'Sprint Started', value: 'sprint.started' },
				],
			},
		],
	};

	methods = {
		loadOptions: {
			async getProjects(this: ILoadOptionsFunctions): Promise<INodePropertyOptions[]> {
				const projects = (await veqsioRequest.call(this, 'GET', '/project')) as Array<{ id: number; key: string; name: string }>;
				return projects.map((p) => ({ name: `${p.name} (${p.key})`, value: p.id }));
			},
		},
	};

	webhookMethods = {
		default: {
			async checkExists(this: IHookFunctions): Promise<boolean> {
				const data = this.getWorkflowStaticData('node');
				if (!data.webhookId) return false;
				const res = (await veqsioRequest.call(this, 'GET', '/webhook')) as { webhooks: Array<{ id: number; url: string }> };
				const mine = res.webhooks.find((w) => w.id === data.webhookId);
				// A different URL means the workflow was re-activated under another address (test vs production): register again.
				if (mine && mine.url === this.getNodeWebhookUrl('default') && data.secret) return true;
				if (mine) await veqsioRequest.call(this, 'DELETE', `/webhook/${mine.id}`);
				delete data.webhookId;
				delete data.secret;
				return false;
			},

			async create(this: IHookFunctions): Promise<boolean> {
				const data = this.getWorkflowStaticData('node');
				const url = this.getNodeWebhookUrl('default');
				if (!url) throw new NodeOperationError(this.getNode(), 'No webhook URL');
				const secret = randomBytes(32).toString('hex');
				const created = (await veqsioRequest.call(this, 'POST', '/webhook', {
					url,
					secret,
					projectId: Number(this.getNodeParameter('projectId')),
					events: this.getNodeParameter('events') as string[],
				} as IDataObject)) as { id: number };
				data.webhookId = created.id;
				data.secret = secret;
				return true;
			},

			async delete(this: IHookFunctions): Promise<boolean> {
				const data = this.getWorkflowStaticData('node');
				if (data.webhookId) {
					try {
						await veqsioRequest.call(this, 'DELETE', `/webhook/${data.webhookId}`);
					} catch (error) {
						// already gone: nothing left to delete
						if ((error as { httpCode?: string }).httpCode !== '404') return false;
					}
				}
				delete data.webhookId;
				delete data.secret;
				return true;
			},
		},
	};

	async webhook(this: IWebhookFunctions): Promise<IWebhookResponseData> {
		const req = this.getRequestObject();
		const res = this.getResponseObject();
		const secret = this.getWorkflowStaticData('node').secret as string | undefined;
		const raw = (req as unknown as { rawBody?: Buffer }).rawBody;

		// The signature is over the exact bytes Veqsio sent, so without the raw body nothing can be verified: refuse.
		if (!secret || !raw || !signatureMatches(secret, raw, req.headers['x-veqsio-signature'])) {
			res.status(401).send('Invalid signature');
			return { noWebhookResponse: true };
		}

		const body = this.getBodyData() as IDataObject; // { event, timestamp, payload }
		return {
			workflowData: [
				this.helpers.returnJsonArray({
					...body,
					deliveryId: req.headers['x-veqsio-delivery'] as string | undefined,
				}),
			],
		};
	}
}
