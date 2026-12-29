'use strict';

// Every request carries the personal access token. A 401 means the token is wrong or expired: ask for a new one.
const addAuth = (request, z, bundle) => {
  request.headers = request.headers || {};
  request.headers.Authorization = `Bearer ${bundle.authData.accessToken}`;
  request.headers.Accept = 'application/json';
  return request;
};

const handleErrors = (response, z) => {
  // 401: leave it to Zapier, which treats it as "the connection needs to be reconnected".
  if (response.status === 401) return response;
  // Deleting a webhook that is already gone is fine (performUnsubscribe).
  if (response.status === 404 && response.request && response.request.method === 'DELETE') return response;
  if (response.status >= 400) {
    // Veqsio errors are { errorMessages: [...] }
    const msg = response.data && Array.isArray(response.data.errorMessages) && response.data.errorMessages.join(' ');
    throw new z.errors.Error(msg || `Veqsio answered HTTP ${response.status}`, 'VeqsioError', response.status);
  }
  return response;
};

module.exports = { addAuth, handleErrors };
