/** Safe diagnostics: never relay raw upstream body, URL, headers, or credentials. */
export const PROVIDER_FAILURES={
 PROVIDER_EXECUTION_ABORTED:'Request cancelled.',
 PROVIDER_EXECUTION_DENIED:'Tomny security policy denied the request. Check the saved provider and account permissions.',
 PROVIDER_EXECUTION_INVALID_DESTINATION:'Invalid provider endpoint or changed saved URL. Recheck and save the provider.',
 PROVIDER_EXECUTION_REQUEST_TOO_LARGE:'Provider request exceeds the supported size. Start a shorter conversation.',
 PROVIDER_EXECUTION_RESPONSE_TOO_LARGE:'Provider response exceeds the supported size.',
 PROVIDER_EXECUTION_NETWORK_FAILED:'Cannot connect to the provider. Check the router, network, and TLS connection.',
 PROVIDER_EXECUTION_TIMEOUT:'Provider request timed out. Check the router and try again.',
 PROVIDER_EXECUTION_RESPONSE_INVALID:'Provider returned an invalid or unsupported response format.',
 PROVIDER_EXECUTION_UNAVAILABLE:'Selected provider or model is not available. Check the model list and enabled connection.',
 PROVIDER_EXECUTION_BAD_REQUEST:'Upstream HTTP 400/405/413/415/422: provider rejected the request. Check model and API format.',
 PROVIDER_EXECUTION_AUTH_FAILED:'Upstream HTTP 401: authentication failed. Check the saved API key or account session.',
 PROVIDER_EXECUTION_ACCESS_DENIED:'Upstream HTTP 403: provider denied access. Check account and model permissions.',
 PROVIDER_EXECUTION_NOT_FOUND:'Upstream HTTP 404: API endpoint or model not found. Check the base URL and model ID.',
 PROVIDER_EXECUTION_PAYMENT_REQUIRED:'Upstream HTTP 402: provider requires credits or payment.',
 PROVIDER_EXECUTION_RATE_LIMITED:'Upstream HTTP 429: quota or rate limit exceeded. Check provider limits.',
 PROVIDER_EXECUTION_UPSTREAM_TIMEOUT:'Upstream HTTP 408 or 504: router or upstream provider timed out.',
 PROVIDER_EXECUTION_UPSTREAM_FAILED:'Upstream server returned an HTTP 5xx error. Check the router or provider status.',
 PROVIDER_EXECUTION_HTTP_REJECTED:'Upstream HTTP request rejected. Check provider settings and API compatibility.',
 PROVIDER_EXECUTION_STREAM_INCOMPLETE:'Provider closed the stream without completing the response.',
 PROVIDER_EXECUTION_STREAM_UNSUPPORTED:'Provider returned unsupported tool calls in a text-only stream.',
 PROVIDER_EXECUTION_STREAM_FAILED:'Provider reported an error while streaming.',
 MODEL_NOT_ALLOWED:'Selected model is not allowed for this Gateway consumer.',
 MODEL_CONSUMER_REVOKED:'Gateway model access was revoked. Reconnect the agent.',
 MODEL_REQUEST_CANCELLED:'Request cancelled.',
 MODEL_STREAM_INCOMPLETE:'Gateway stream ended before the full response was received.',
 MODEL_EXECUTION_FAILED:'Model execution failed inside Tomny.',
} as const;
export type PublicProviderFailure=keyof typeof PROVIDER_FAILURES;
export function providerHttpFailure(status:number):PublicProviderFailure{
 switch(status){
  case 400:case 405:case 413:case 415:case 422:return 'PROVIDER_EXECUTION_BAD_REQUEST';
  case 401:return 'PROVIDER_EXECUTION_AUTH_FAILED';
  case 402:return 'PROVIDER_EXECUTION_PAYMENT_REQUIRED';
  case 403:return 'PROVIDER_EXECUTION_ACCESS_DENIED';
  case 404:return 'PROVIDER_EXECUTION_NOT_FOUND';
  case 408:case 504:return 'PROVIDER_EXECUTION_UPSTREAM_TIMEOUT';
  case 429:return 'PROVIDER_EXECUTION_RATE_LIMITED';
  default:return status>=500&&status<=599?'PROVIDER_EXECUTION_UPSTREAM_FAILED':'PROVIDER_EXECUTION_HTTP_REJECTED';
 }
}
/** Only known exact codes cross the boundary, never arbitrary error strings. */
export function publicProviderFailure(error:unknown):PublicProviderFailure{
 const message=error instanceof Error?error.message:'';
 return Object.hasOwn(PROVIDER_FAILURES,message)?message as PublicProviderFailure:'MODEL_EXECUTION_FAILED';
}
export function describeProviderFailure(error:unknown){
 const code=publicProviderFailure(error);
 return {code,message:PROVIDER_FAILURES[code],type:'tomni_gateway_error' as const};
}
