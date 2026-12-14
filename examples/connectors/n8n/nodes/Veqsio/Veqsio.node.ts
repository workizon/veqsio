import type {
	IDataObject,
	IExecuteFunctions,
	ILoadOptionsFunctions,
	INodeExecutionData,
	INodePropertyOptions,
	INodeType,
	INodeTypeDescription,
} from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';
import { veqsioRequest } from './GenericFunctions';

const splitList = (v: unknown): string[] =>
	String(v ?? '')
		.split(',')
		.map((s) => s.trim())
		.filter(Boolean);

export class Veqsio implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Veqsio',
		name: 'veqsio',
		icon: 'file:veqsio.svg',
		group: ['transform'],
		version: 1,
		subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
		description: 'Create, read, update, search and transition issues in Veqsio',
		defaults: { name: 'Veqsio' },
		inputs: ['main'],
		outputs: ['main'],
		credentials: [{ name: 'veqsioApi', required: true }],
		properties: [
			{
				displayName: 'Resource',
				name: 'resource',
				type: 'options',
				noDataExpression: true,
				options: [{ name: 'Issue', value: 'issue' }],
				default: 'issue',
			},
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['issue'] } },
				options: [
					{ name: 'Add Comment', value: 'addComment', action: 'Add a comment to an issue' },
					{ name: 'Create', value: 'create', action: 'Create an issue' },
					{ name: 'Get', value: 'get', action: 'Get an issue' },
					{ name: 'Search', value: 'search', action: 'Search issues with JQL' },
					{ name: 'Transition', value: 'transition', action: 'Move an issue to another status' },
					{ name: 'Update', value: 'update', action: 'Update an issue' },
				],
				default: 'create',
			},

			// create
			{
				displayName: 'Project Name or ID',
				name: 'projectId',
				type: 'options',
				typeOptions: { loadOptionsMethod: 'getProjects' },
				required: true,
				default: '',
				description:
					'Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>',
				displayOptions: { show: { resource: ['issue'], operation: ['create'] } },
			},
			{
				displayName: 'Issue Type Name or ID',
				name: 'issueTypeId',
				type: 'options',
				typeOptions: { loadOptionsMethod: 'getIssueTypes' },
				required: true,
				default: '',
				description:
					'Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>',
				displayOptions: { show: { resource: ['issue'], operation: ['create'] } },
			},
			{
				displayName: 'Summary',
				name: 'summary',
				type: 'string',
				required: true,
				default: '',
				displayOptions: { show: { resource: ['issue'], operation: ['create'] } },
			},

			// issue key (everything except create and search)
			{
				displayName: 'Issue Key',
				name: 'issueKey',
				type: 'string',
				required: true,
				default: '',
				placeholder: 'PROJ-123',
				displayOptions: { show: { resource: ['issue'], operation: ['get', 'update', 'transition', 'addComment'] } },
			},

			// transition
			{
				displayName: 'Transition Name or ID',
				name: 'transitionId',
				type: 'options',
				typeOptions: { loadOptionsMethod: 'getTransitions', loadOptionsDependsOn: ['issueKey'] },
				required: true,
				default: '',
				description:
					'The transitions available to the token owner right now. Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
				displayOptions: { show: { resource: ['issue'], operation: ['transition'] } },
			},
			{
				displayName: 'Comment',
				name: 'transitionComment',
				type: 'string',
				default: '',
				description: 'Optional comment added with the transition',
				displayOptions: { show: { resource: ['issue'], operation: ['transition'] } },
			},

			// comment
			{
				displayName: 'Comment',
				name: 'commentBody',
				type: 'string',
				typeOptions: { rows: 4 },
				required: true,
				default: '',
				displayOptions: { show: { resource: ['issue'], operation: ['addComment'] } },
			},

			// search
			{
				displayName: 'JQL',
				name: 'jql',
				type: 'string',
				required: true,
				default: '',
				placeholder: 'project = PROJ AND status = "In Progress" ORDER BY updated DESC',
				displayOptions: { show: { resource: ['issue'], operation: ['search'] } },
			},
			{
				displayName: 'Return All',
				name: 'returnAll',
				type: 'boolean',
				default: false,
				description: 'Whether to return all results or only up to a given limit',
				displayOptions: { show: { resource: ['issue'], operation: ['search'] } },
			},
			{
				displayName: 'Limit',
				name: 'limit',
				type: 'number',
				typeOptions: { minValue: 1, maxValue: 1000 },
				default: 50,
				description: 'Max number of results to return',
				displayOptions: { show: { resource: ['issue'], operation: ['search'], returnAll: [false] } },
			},

			// optional fields
			{
				displayName: 'Additional Fields',
				name: 'additionalFields',
				type: 'collection',
				placeholder: 'Add Field',
				default: {},
				displayOptions: { show: { resource: ['issue'], operation: ['create'] } },
				options: [
					{ displayName: 'Assignee ID', name: 'assigneeId', type: 'number', default: 0, description: 'Numeric user ID' },
					{ displayName: 'Description', name: 'description', type: 'string', typeOptions: { rows: 4 }, default: '' },
					{ displayName: 'Labels', name: 'labels', type: 'string', default: '', description: 'Comma-separated' },
					{ displayName: 'Priority ID', name: 'priorityId', type: 'number', default: 0, description: 'Numeric priority ID' },
				],
			},
			{
				displayName: 'Update Fields',
				name: 'updateFields',
				type: 'collection',
				placeholder: 'Add Field',
				default: {},
				displayOptions: { show: { resource: ['issue'], operation: ['update'] } },
				options: [
					{ displayName: 'Assignee ID', name: 'assigneeId', type: 'number', default: 0, description: 'Numeric user ID' },
					{ displayName: 'Description', name: 'description', type: 'string', typeOptions: { rows: 4 }, default: '' },
					{ displayName: 'Labels', name: 'labels', type: 'string', default: '', description: 'Comma-separated; replaces the existing labels' },
					{ displayName: 'Priority ID', name: 'priorityId', type: 'number', default: 0, description: 'Numeric priority ID' },
					{ displayName: 'Summary', name: 'summary', type: 'string', default: '' },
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
			async getIssueTypes(this: ILoadOptionsFunctions): Promise<INodePropertyOptions[]> {
				const types = (await veqsioRequest.call(this, 'GET', '/issuetype')) as Array<{ id: string; name: string }>;
				return types.map((t) => ({ name: t.name, value: Number(t.id) }));
			},
			async getTransitions(this: ILoadOptionsFunctions): Promise<INodePropertyOptions[]> {
				const key = this.getCurrentNodeParameter('issueKey') as string;
				if (!key) return [];
				const res = (await veqsioRequest.call(this, 'GET', `/issue/${encodeURIComponent(key)}/transitions`)) as {
					transitions: Array<{ id: number | string; name: string; to: { name: string } }>;
				};
				return res.transitions.map((t) => ({ name: `${t.name} (to ${t.to.name})`, value: t.id }));
			},
		},
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const items = this.getInputData();
		const out: INodeExecutionData[] = [];

		for (let i = 0; i < items.length; i++) {
			try {
				const operation = this.getNodeParameter('operation', i) as string;
				let result: IDataObject | IDataObject[];

				if (operation === 'create') {
					const extra = this.getNodeParameter('additionalFields', i) as IDataObject;
					const fields: IDataObject = {
						project: { id: Number(this.getNodeParameter('projectId', i)) },
						issuetype: { id: Number(this.getNodeParameter('issueTypeId', i)) },
						summary: this.getNodeParameter('summary', i),
					};
					if (extra.description) fields.description = extra.description;
					if (extra.priorityId) fields.priority = { id: Number(extra.priorityId) };
					if (extra.assigneeId) fields.assignee = { id: Number(extra.assigneeId) };
					if (extra.labels) fields.labels = splitList(extra.labels);
					// the API answers { id, key, self }
					result = await veqsioRequest.call(this, 'POST', '/issue', { fields });
				} else if (operation === 'get') {
					const key = this.getNodeParameter('issueKey', i) as string;
					result = await veqsioRequest.call(this, 'GET', `/issue/${encodeURIComponent(key)}`);
				} else if (operation === 'update') {
					const key = this.getNodeParameter('issueKey', i) as string;
					const upd = this.getNodeParameter('updateFields', i) as IDataObject;
					const fields: IDataObject = {};
					if (upd.summary !== undefined) fields.summary = upd.summary;
					if (upd.description !== undefined) fields.description = upd.description;
					if (upd.priorityId) fields.priority = { id: Number(upd.priorityId) };
					if (upd.assigneeId) fields.assignee = { id: Number(upd.assigneeId) };
					if (upd.labels !== undefined) fields.labels = splitList(upd.labels);
					if (Object.keys(fields).length === 0) {
						throw new NodeOperationError(this.getNode(), 'Add at least one field to update', { itemIndex: i });
					}
					// the API answers with the updated issue
					result = await veqsioRequest.call(this, 'PUT', `/issue/${encodeURIComponent(key)}`, { fields });
				} else if (operation === 'search') {
					const jql = this.getNodeParameter('jql', i) as string;
					const returnAll = this.getNodeParameter('returnAll', i) as boolean;
					const limit = returnAll ? Infinity : (this.getNodeParameter('limit', i) as number);
					const issues: IDataObject[] = [];
					let startAt = 0;
					while (issues.length < limit) {
						const page = Math.min(100, limit - issues.length);
						const res = (await veqsioRequest.call(this, 'GET', '/search', undefined, {
							jql,
							startAt,
							maxResults: page,
						})) as { issues: IDataObject[]; total: number };
						issues.push(...res.issues);
						startAt += res.issues.length;
						if (res.issues.length === 0 || startAt >= res.total) break;
					}
					result = issues;
				} else if (operation === 'transition') {
					const key = this.getNodeParameter('issueKey', i) as string;
					const comment = this.getNodeParameter('transitionComment', i) as string;
					const body: IDataObject = { transition: { id: String(this.getNodeParameter('transitionId', i)) } };
					if (comment) body.comment = comment;
					// the API answers an empty object
					await veqsioRequest.call(this, 'POST', `/issue/${encodeURIComponent(key)}/transitions`, body);
					result = { success: true, issueKey: key };
				} else if (operation === 'addComment') {
					const key = this.getNodeParameter('issueKey', i) as string;
					result = await veqsioRequest.call(this, 'POST', `/issue/${encodeURIComponent(key)}/comment`, {
						body: this.getNodeParameter('commentBody', i) as string,
					});
				} else {
					throw new NodeOperationError(this.getNode(), `Unknown operation ${operation}`, { itemIndex: i });
				}

				for (const r of Array.isArray(result) ? result : [result]) {
					out.push({ json: r, pairedItem: { item: i } });
				}
			} catch (error) {
				if (this.continueOnFail()) {
					out.push({ json: { error: (error as Error).message }, pairedItem: { item: i } });
					continue;
				}
				throw error;
			}
		}
		return [out];
	}
}
