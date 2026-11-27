'use strict';
const { requestJson, extractOutputText } = require('./provider-common');

class GeminiAdapter {
  constructor(env=process.env, fetchImpl=global.fetch) { this.apiKey=env.GEMINI_API_KEY||''; this.model=env.GEMINI_MODEL||'gemini-3.8-flash'; this.fetch=fetchImpl; }
  async generateText({prompt,mode,source='',history=[]}) {
    const instructions=mode==='generate'
      ? 'You are a senior browser-game developer. Return only a complete, self-contained HTML document with inline CSS and JavaScript. It must run in a sandboxed iframe, be responsive and playable, and use no external scripts, libraries, network requests, or explanations.'
      : 'You are the Worldforge AI Game Studio coding assistant. Help edit the supplied browser-game project. When code changes are requested, return a complete replacement HTML document in one ```html code block, followed by a brief explanation. Never claim edits were applied; the user applies them in the editor.';
    const context=mode==='generate'?'':`Project source supplied for this request:\n${source.slice(0,30000)}\n\nRecent conversation supplied for this request:\n${history.slice(-8).map(m=>`${m.role}: ${String(m.content||'').slice(0,3000)}`).join('\n')}`;
    const interaction=await requestJson(this.fetch,'https://generativelanguage.googleapis.com/v1beta/interactions',{
      method:'POST',headers:{'Content-Type':'application/json','x-goog-api-key':this.apiKey},
      body:JSON.stringify({model:this.model,system_instruction:instructions,input:`${context}\n\nUser request:\n${prompt}`,store:false})
    },120000,'Gemini');
    const text=extractOutputText(interaction);
    if(!text) throw Object.assign(new Error('Gemini returned no text output.'),{status:502,providerState:'request-failed'});
    return {text,model:this.model};
  }
}
module.exports={GeminiAdapter};
