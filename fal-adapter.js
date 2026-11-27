'use strict';
const { requestJson }=require('./provider-common');
const MODEL_PATH=/^[a-z0-9][a-z0-9._-]*(?:\/[a-z0-9][a-z0-9._-]*){1,7}$/i;
class FalAdapter {
  constructor(env=process.env,fetchImpl=global.fetch){this.apiKey=env.FAL_KEY||'';this.model=env.FAL_VIDEO_MODEL||'';this.fetch=fetchImpl;}
  validateModel(){if(!MODEL_PATH.test(this.model))throw Object.assign(new Error('Set FAL_VIDEO_MODEL to a documented fal.ai model endpoint path.'),{status:400,providerState:'missing-settings'});return this.model;}
  async submit(input){const model=this.validateModel();return requestJson(this.fetch,`https://queue.fal.run/${model}`,{method:'POST',headers:{Authorization:`Key ${this.apiKey}`,'Content-Type':'application/json','X-Fal-No-Retry':'1','X-Fal-Store-IO':'0'},body:JSON.stringify(input)},30000,'fal.ai');}
  validateTaskUrl(taskUrl,requestId,suffix){const url=new URL(taskUrl);const ownerApp=this.validateModel().split('/').slice(0,2).join('/');const expected=`/${ownerApp}/requests/${requestId}${suffix}`;if(url.protocol!=='https:'||url.hostname!=='queue.fal.run'||url.pathname!==expected)throw Object.assign(new Error('fal.ai returned an unexpected task URL.'),{status:502,providerState:'request-failed'});return url;}
  async getStatus(statusUrl,requestId){const url=this.validateTaskUrl(statusUrl,requestId,'/status');return requestJson(this.fetch,url.href,{method:'GET',headers:{Authorization:`Key ${this.apiKey}`}},30000,'fal.ai');}
  async getResult(responseUrl,requestId){const url=this.validateTaskUrl(responseUrl,requestId,'');return requestJson(this.fetch,url.href,{method:'GET',headers:{Authorization:`Key ${this.apiKey}`}},60000,'fal.ai');}
}
FalAdapter.MODEL_PATH=MODEL_PATH;
module.exports={FalAdapter};
