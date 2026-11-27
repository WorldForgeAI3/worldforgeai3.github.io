'use strict';

function classifyProviderError(status, body = {}, provider = 'AI provider') {
  const detail = String(body.error?.message || body.detail || body.message || '');
  if (status === 401 || status === 403) return Object.assign(new Error(`${provider} rejected the configured credentials. Check the key and its permissions.`), { status:502, providerState:'invalid-key' });
  if (status === 402 || status === 429 || /quota|billing|credit|payment/i.test(detail)) return Object.assign(new Error(`${provider} reports a quota, rate-limit, or billing restriction. Check the provider account.`), { status:429, providerState:'quota-unavailable' });
  if (status === 408 || status === 504) return Object.assign(new Error(`${provider} request timed out. Check the provider task before trying again.`), { status:504, providerState:'request-failed' });
  const safe = detail.replace(/(key|token|authorization)\s*[:=]\s*[^\s,;]+/ig, '$1=[redacted]').slice(0,500);
  return Object.assign(new Error(safe || `${provider} request failed (HTTP ${status}).`), { status:502, providerState:'request-failed' });
}

async function requestJson(fetchImpl, url, options, timeoutMs, provider) {
  let response;
  try { response = await fetchImpl(url, { ...options, signal:AbortSignal.timeout(timeoutMs) }); }
  catch (error) {
    const timeout = error?.name === 'TimeoutError' || error?.name === 'AbortError';
    throw Object.assign(new Error(timeout ? `${provider} request timed out.` : `${provider} could not be reached.`), { status:timeout?504:502, providerState:'request-failed' });
  }
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw classifyProviderError(response.status, body, provider);
  return body;
}

function extractOutputText(interaction) {
  const steps = interaction.steps || [];
  const current = steps.filter(step => step.type === 'model_output');
  return current.flatMap(step => step.content || []).filter(part => part.type === 'text').map(part => part.text || '').join('\n').trim();
}

module.exports = { classifyProviderError, requestJson, extractOutputText };
