import type { IDataObject, IExecuteFunctions, IHookFunctions, ILoadOptionsFunctions, IHttpRequestMethods, IHttpRequestOptions } from 'n8n-workflow';

type Ctx = IExecuteFunctions | IHookFunctions | ILoadOptionsFunctions;

/** One authenticated call to the Veqsio REST API (/rest/api/2/...). */
export async function veqsioRequest(
	this: Ctx,
	method: IHttpRequestMethods,
	path: string,
	body?: IDataObject,
	qs?: IDataObject,
): Promise<any> {
	const credentials = await this.getCredentials('veqsioApi');
	const options: IHttpRequestOptions = {
		method,
		url: `${String(credentials.baseUrl).replace(/\/+$/, '')}/rest/api/2${path}`,
		json: true,
	};
	if (body !== undefined) options.body = body;
	if (qs !== undefined) options.qs = qs;
	return this.helpers.httpRequestWithAuthentication.call(this, 'veqsioApi', options);
}
