'use strict';
const { requestJson } = require('./provider-common');
class MeshyAdapter {
  constructor(env=process.env,fetchImpl=global.fetch){this.apiKey=env.MESHY_API_KEY||'';this.model=env.MESHY_TEXT_TO_3D_MODEL||'meshy-7.1';this.fetch=fetchImpl;}
  async request(path,options={}){return requestJson(this.fetch,`https://api.meshy.ai/openapi/v2/text-to-3d${path}`,{...options,headers:{Authorization:`Bearer ${this.apiKey}`,'Content-Type':'application/json',...(options.headers||{})}},120000,'Meshy');}
  async createPreview(prompt){return this.request('',{method:'POST',body:JSON.stringify({mode:'preview',prompt,ai_model:this.model,target_formats:['glb']})});}
  async createRefine(previewTaskId){return this.request('',{method:'POST',body:JSON.stringify({mode:'refine',preview_task_id:previewTaskId,target_formats:['glb']})});}
  async getTask(id){return this.request(`/${encodeURIComponent(id)}`,{method:'GET',headers:{Authorization:`Bearer ${this.apiKey}`}});}
}
module.exports={MeshyAdapter};
