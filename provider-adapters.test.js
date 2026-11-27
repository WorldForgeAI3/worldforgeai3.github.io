'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {OpenAIAdapter}=require('./openai-adapter');
const {GeminiAdapter}=require('./gemini-adapter');
const {MeshyAdapter}=require('./meshy-adapter');
const {FalAdapter}=require('./fal-adapter');
const {ElevenLabsAdapter}=require('./elevenlabs-adapter');
const {classifyProviderError}=require('./provider-common');

const json=(value,status=200)=>new Response(JSON.stringify(value),{status,headers:{'Content-Type':'application/json'}});
test('Gemini uses server key header and extracts real text response',async()=>{
  let call;const adapter=new GeminiAdapter({GEMINI_API_KEY:'test-secret'},async(url,options)=>{call={url,options};return json({steps:[{type:'model_output',content:[{type:'text',text:'<html>playable</html>'}]}]});});
  const result=await adapter.generateText({prompt:'make a game',mode:'generate'});assert.match(call.url,/v1beta\/interactions$/);assert.equal(call.options.headers['x-goog-api-key'],'test-secret');assert.equal(JSON.parse(call.options.body).store,false);assert.equal(result.text,'<html>playable</html>');
});
test('OpenAI text includes recent context and image generation returns requested format',async()=>{
  const calls=[];const adapter=new OpenAIAdapter({OPENAI_API_KEY:'test-secret',OPENAI_IMAGE_MODEL:'gpt-image-2.6-flare'},async(url,options)=>{calls.push({url,body:JSON.parse(options.body)});return url.includes('/images/')?json({data:[{b64_json:Buffer.from('png').toString('base64')}]}):json({output:[{content:[{type:'output_text',text:'done'}]}]});});
  await adapter.generateText({prompt:'continue',mode:'chat',history:[{role:'assistant',content:'prior'}]});assert.match(calls[0].body.input,/prior/);
  const image=await adapter.generateImage('star',{outputFormat:'webp',quality:'high'});assert.equal(image.format,'webp');assert.equal(calls[1].body.output_format,'webp');assert.equal(calls[1].body.quality,'high');
});
test('Meshy sends separate preview and refine requests',async()=>{
  const calls=[];const adapter=new MeshyAdapter({MESHY_API_KEY:'test-secret'},async(url,options)=>{calls.push(JSON.parse(options.body));return json({result:'task-1'});});
  await adapter.createPreview('moss fox');await adapter.createRefine('task-1');assert.equal(calls[0].mode,'preview');assert.equal(calls[1].mode,'refine');assert.equal(calls[1].preview_task_id,'task-1');
});
test('fal model path and task URLs are constrained to configured queue endpoint',async()=>{
  const adapter=new FalAdapter({FAL_KEY:'test-secret',FAL_VIDEO_MODEL:'owner/model'});assert.equal(adapter.validateTaskUrl('https://queue.fal.run/owner/model/requests/abc/status','abc','/status').hostname,'queue.fal.run');assert.throws(()=>adapter.validateTaskUrl('https://attacker.example/owner/model/requests/abc/status','abc','/status'));
  const invalid=new FalAdapter({FAL_KEY:'x',FAL_VIDEO_MODEL:'https://attacker.example'});assert.throws(()=>invalid.validateModel());
});
test('ElevenLabs audio adapter returns binary output',async()=>{
  let request;const adapter=new ElevenLabsAdapter({ELEVENLABS_API_KEY:'test-secret'},async(url,options)=>{request={url,options};return new Response(Buffer.from([1,2,3]),{status:200});});
  const audio=await adapter.sound('rain',3);assert.deepEqual([...audio],[1,2,3]);assert.equal(request.options.headers['xi-api-key'],'test-secret');assert.equal(JSON.parse(request.options.body).duration_seconds,3);
});
test('provider errors distinguish credentials, quota, and network failures without leaking keys',()=>{
  const auth=classifyProviderError(401,{error:{message:'Authorization: secret-key-123'}},'Meshy');assert.equal(auth.providerState,'invalid-key');assert.doesNotMatch(auth.message,/secret-key-123/);
  assert.equal(classifyProviderError(429,{detail:'rate limit'},'fal.ai').providerState,'quota-unavailable');
  assert.equal(classifyProviderError(504,{},'Gemini').providerState,'request-failed');
});
