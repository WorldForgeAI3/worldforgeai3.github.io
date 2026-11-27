const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { createProviderRegistry } = require('./provider-registry');
const { classifyProviderError } = require('./provider-common');

const ROOT = __dirname;
const PROJECTS = ROOT;
const ASSETS = ROOT;
try { process.loadEnvFile(path.join(ROOT, '.env')); } catch (error) { if (error.code !== 'ENOENT') console.warn('Could not load .env:', error.message); }
const PORT = Number(process.env.PORT || 4174);
const HOST = '127.0.0.1';
fs.mkdirSync(ROOT, { recursive: true });
const providerRegistry = createProviderRegistry();

const usageFile = path.join(ROOT, 'usage.json');
const jobsFile = path.join(ROOT, 'jobs.json');
const settingsFile = path.join(ROOT, 'studio-settings.json');
const healthFile = path.join(ROOT, 'provider-health.json');
const assetsIndexFile = path.join(ROOT, 'studio-assets.json');
const usageDefaults = {textCalls:0,imageCalls:0,threePreviewCalls:0,threeRefineCalls:0,videoCalls:0,soundCalls:0,musicCalls:0,failedCalls:0,lastCallAt:null};
function readUsage() {
  try { return {...usageDefaults,...JSON.parse(fs.readFileSync(usageFile, 'utf8'))}; }
  catch { return {...usageDefaults}; }
}
function writeUsage(usage) { fs.writeFileSync(usageFile, JSON.stringify(usage, null, 2)); }
function recordUsage(kind, failed = false) {
  const usage = readUsage();
  if (failed) usage.failedCalls += 1;
  else usage[kind] = (usage[kind]||0) + 1;
  usage.lastCallAt = new Date().toISOString();
  writeUsage(usage);
}

const mime = { '.html':'text/html; charset=utf-8', '.css':'text/css; charset=utf-8', '.js':'text/javascript; charset=utf-8', '.json':'application/json; charset=utf-8', '.png':'image/png', '.jpg':'image/jpeg', '.jpeg':'image/jpeg', '.webp':'image/webp', '.gif':'image/gif', '.svg':'image/svg+xml', '.mp4':'video/mp4', '.webm':'video/webm', '.wav':'audio/wav', '.mp3':'audio/mpeg', '.obj':'text/plain; charset=utf-8', '.glb':'model/gltf-binary', '.gltf':'model/gltf+json', '.fbx':'application/octet-stream', '.stl':'model/stl', '.usdz':'model/vnd.usdz+zip' };
const firebaseProjectId = /projectId\s*:\s*['"]([^'"]+)['"]/.exec(fs.readFileSync(path.join(ROOT,'firebase-config.js'),'utf8'))?.[1] || '';
let firebaseCerts = null, firebaseCertsExpireAt = 0;
async function getFirebaseCerts() {
  if(firebaseCerts && Date.now()<firebaseCertsExpireAt)return firebaseCerts;
  const response=await fetch('https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com',{signal:AbortSignal.timeout(10000)});
  if(!response.ok)throw new Error('Firebase signing certificates are temporarily unavailable.');
  const certs=await response.json(), maxAge=Number(/max-age=(\d+)/i.exec(response.headers.get('cache-control')||'')?.[1]||300);
  firebaseCerts=certs;firebaseCertsExpireAt=Date.now()+Math.max(60,maxAge)*1000;return certs;
}
async function verifyFirebaseToken(token) {
  if(!firebaseProjectId)return null;
  const parts=String(token||'').split('.');if(parts.length!==3)return null;
  let header,claims;try{header=JSON.parse(Buffer.from(parts[0],'base64url').toString());claims=JSON.parse(Buffer.from(parts[1],'base64url').toString());}catch{return null;}
  const now=Math.floor(Date.now()/1000);
  if(header.alg!=='RS256'||!header.kid||claims.aud!==firebaseProjectId||claims.iss!==`https://securetoken.google.com/${firebaseProjectId}`||typeof claims.sub!=='string'||!claims.sub||!Number.isFinite(claims.exp)||claims.exp<now-30||!Number.isFinite(claims.iat)||claims.iat>now+30||!Number.isFinite(claims.auth_time)||claims.auth_time>now+30)return null;
  const cert=(await getFirebaseCerts())[header.kid];if(!cert)return null;
  try{const signature=Buffer.from(parts[2],'base64url'),verified=crypto.verify('RSA-SHA256',Buffer.from(`${parts[0]}.${parts[1]}`),cert,signature);return verified?claims:null;}catch{return null;}
}
const assetExtensions = new Set(Object.keys(mime).filter(ext=>!['.html','.css','.js','.json'].includes(ext)));
function json(res, status, body) {
  const data = JSON.stringify(body);
  res.writeHead(status, { 'Content-Type':'application/json; charset=utf-8', 'Cache-Control':'no-store', 'Content-Length':Buffer.byteLength(data), 'X-Content-Type-Options':'nosniff' });
  res.end(data);
}
function fail(res, status, message, extra = {}) { json(res, status, { error:message, ...extra }); }
function readBody(req, max = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', chunk => { body += chunk; if (Buffer.byteLength(body) > max) { reject(Object.assign(new Error('Request body is too large.'), { status:413 })); req.destroy(); } });
    req.on('end', () => { try { resolve(body ? JSON.parse(body) : {}); } catch { reject(Object.assign(new Error('Expected valid JSON.'), { status:400 })); } });
    req.on('error', reject);
  });
}
function readHealth(){try{return JSON.parse(fs.readFileSync(healthFile,'utf8'));}catch{return {};}}
function updateHealth(id,state,message=null){const health=readHealth();health[id]={state,checkedAt:new Date().toISOString(),message:message?String(message).slice(0,300):null};fs.writeFileSync(healthFile,JSON.stringify(health,null,2));}
function catalog(){const health=readHealth();return providerRegistry.definitions.map(item=>({...item,state:item.configured?'configured':item.id==='fal-video'&&providerRegistry.fal.apiKey?'needs-settings':'needs-key',verification:health[item.id]?.state||'not-tested',verificationMessage:health[item.id]?.message||null,verifiedAt:health[item.id]?.checkedAt||null,env:item.key}));}
function readJobs(){try{const jobs=JSON.parse(fs.readFileSync(jobsFile,'utf8'));return Array.isArray(jobs)?jobs:[];}catch{return [];}}
function writeJobs(jobs){fs.writeFileSync(jobsFile,JSON.stringify(jobs,null,2));}
function readSettings(){try{return JSON.parse(fs.readFileSync(settingsFile,'utf8'));}catch{return {};}}
function activeTextProvider(){const configured=readSettings().activeTextProvider;return ['gemini','openai'].includes(configured)?configured:providerRegistry.activeTextProvider;}
function setActiveTextProvider(value){if(!['gemini','openai'].includes(value))throw Object.assign(new Error('Choose Gemini or OpenAI.'),{status:400});const settings=readSettings();settings.activeTextProvider=value;fs.writeFileSync(settingsFile,JSON.stringify(settings,null,2));}
function safeId(id) { return typeof id === 'string' && /^[a-f0-9-]{36}$/.test(id); }
function projectPath(id) { if (!safeId(id)) throw Object.assign(new Error('Invalid project id.'), { status:400 }); return path.join(PROJECTS, `${id}.json`); }
function readProject(id) {
  const file = projectPath(id);
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') throw Object.assign(new Error('Project not found.'), { status:404 }); throw error; }
}
function writeProject(project) { project.updatedAt = new Date().toISOString(); fs.writeFileSync(projectPath(project.id), JSON.stringify(project, null, 2)); }
function readAssetNames() { try { const names=JSON.parse(fs.readFileSync(assetsIndexFile,'utf8')); return Array.isArray(names)?names.filter(name=>typeof name==='string'):[]; } catch { return []; } }
function assetList() {
  return readAssetNames().flatMap(name => {
    if(!assetExtensions.has(path.extname(name).toLowerCase())) return [];
    try { const file=path.join(ASSETS,name), stat=fs.statSync(file); if(!stat.isFile())return []; return [{name,size:stat.size,modifiedAt:stat.mtime.toISOString(),type:mime[path.extname(name).toLowerCase()]||'application/octet-stream',url:`/assets/${encodeURIComponent(name)}`}]; } catch { return []; }
  }).sort((a,b) => b.modifiedAt.localeCompare(a.modifiedAt));
}
function saveAsset(name,bytes){const safe=safeAssetName(name);const ext=path.extname(safe).toLowerCase();if(!assetExtensions.has(ext))throw Object.assign(new Error('This generated asset format is not supported.'),{status:415});if(bytes.length>100*1024*1024)throw Object.assign(new Error('Generated assets are limited to 100 MB.'),{status:413});fs.writeFileSync(path.join(ASSETS,safe),bytes,{flag:'wx'});const names=readAssetNames();if(!names.includes(safe)){names.push(safe);fs.writeFileSync(assetsIndexFile,JSON.stringify(names,null,2));}return assetList().find(asset=>asset.name===safe);}
const allowedMediaHosts={meshy:new Set(['assets.meshy.ai']),fal:new Set(['v3.fal.media','v3b.fal.media','v3c.fal.media'])};
async function downloadProviderFile(remoteUrl,provider,extension){let parsed;try{parsed=new URL(remoteUrl);}catch{throw Object.assign(new Error('Provider returned an invalid media URL.'),{status:502});}if(parsed.protocol!=='https:'||!allowedMediaHosts[provider]?.has(parsed.hostname))throw Object.assign(new Error('Provider media URL host was not allowed.'),{status:502});let response;try{response=await fetch(parsed.href,{signal:AbortSignal.timeout(90000),redirect:'error'});}catch(error){throw Object.assign(new Error(error?.name==='TimeoutError'?'Provider media download timed out.':'Provider media could not be downloaded.'),{status:502});}if(!response.ok)throw classifyProviderError(response.status,{},provider);const declared=Number(response.headers.get('content-length')||0);if(declared>100*1024*1024)throw Object.assign(new Error('Generated asset is larger than the 100 MB limit.'),{status:413});const reader=response.body?.getReader();if(!reader)throw Object.assign(new Error('Provider returned an empty media response.'),{status:502});const parts=[];let size=0;while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>100*1024*1024){await reader.cancel();throw Object.assign(new Error('Generated asset is larger than the 100 MB limit.'),{status:413});}parts.push(Buffer.from(value));}const bytes=Buffer.concat(parts);if(!bytes.length)throw Object.assign(new Error('Provider returned an empty media response.'),{status:502});const name=`${Date.now()}-${crypto.randomBytes(6).toString('hex')}.${extension}`;return saveAsset(name,bytes);}
function safeAssetName(value) {
  const name = path.basename(String(value || '')).replace(/[^a-zA-Z0-9._-]/g, '_').slice(0,100);
  if (!name || name.startsWith('.')) throw Object.assign(new Error('Invalid asset filename.'), { status:400 });
  return name;
}
async function handleChat(req, res) {
  try {
    const body = await readBody(req, 500_000);
    const prompt = String(body.prompt || '').trim();
    if (!prompt || prompt.length > 12000) return fail(res, 400, 'Enter a prompt between 1 and 12,000 characters.');
    const source = typeof body.source === 'string' ? body.source.slice(0, 30000) : '';
    const isCode = body.mode === 'generate';
    const provider=activeTextProvider(),adapter=provider==='gemini'?providerRegistry.gemini:providerRegistry.openai,id=`${provider}-text`;
    if(!adapter.apiKey){recordUsage('textCalls',true);return fail(res,503,`${provider==='gemini'?'Gemini':'OpenAI'} text is not configured. Add the matching key to .env and restart the server.`,{provider:id,providerState:'missing-key'});}
    const history=Array.isArray(body.history)?body.history.slice(-8).map(message=>({role:message.role==='assistant'?'assistant':'user',content:String(message.content||'').slice(0,3000)})):[];
    const result=await adapter.generateText({prompt,mode:isCode?'generate':'chat',source,history});
    updateHealth(id,'verified',null);recordUsage('textCalls');
    json(res, 200, { ...result, mode:isCode ? 'generate' : 'chat' });
  } catch (error) {recordUsage('textCalls',true);updateHealth(`${activeTextProvider()}-text`,error.providerState||'request-failed',error.message);fail(res,error.status||502,error.message||'AI provider request failed.',{providerState:error.providerState||'request-failed'});}
}
async function handleImage(req, res) {
  try {
    const body = await readBody(req, 30_000);
    const prompt = String(body.prompt || '').trim();
    if (!prompt || prompt.length > 4000) return fail(res, 400, 'Enter an image prompt between 1 and 4,000 characters.');
    if(!providerRegistry.openai.apiKey){recordUsage('imageCalls',true);return fail(res,503,'OpenAI image generation is not configured. Add OPENAI_API_KEY to .env and restart the app.',{providerState:'missing-key'});}
    const size=String(body.size||'1024x1024');if(!/^(auto|1024x1024|1536x1024|1024x1536|\d{3,4}x\d{3,4})$/.test(size))return fail(res,400,'Choose a supported image size.');
    const quality=['auto','low','medium','high'].includes(body.quality)?body.quality:'auto';
    const outputFormat=['png','webp','jpeg'].includes(body.outputFormat)?body.outputFormat:'png';
    const result=await providerRegistry.openai.generateImage(prompt,{size,quality,outputFormat});
    const name=`${Date.now()}-${crypto.randomBytes(5).toString('hex')}.${result.format}`;const asset=saveAsset(name,Buffer.from(result.base64,'base64'));
    updateHealth('openai-image','verified',null);recordUsage('imageCalls');json(res,200,{asset,model:result.model});
  } catch (error) {recordUsage('imageCalls',true);updateHealth('openai-image',error.providerState||'request-failed',error.message);fail(res,error.status||502,error.message||'Image provider request failed.',{providerState:error.providerState||'request-failed'});}
}

function newJob(provider,model,operation,projectId=null){return {id:crypto.randomUUID(),provider,model,operation,projectId:projectId&&safeId(projectId)?projectId:null,createdAt:new Date().toISOString(),status:'queued',progress:null,error:null,resultAssets:[],providerTaskId:null};}
function jobById(id){return readJobs().find(job=>job.id===id);}
function upsertJob(job){const jobs=readJobs(),index=jobs.findIndex(item=>item.id===job.id);if(index<0)jobs.unshift(job);else jobs[index]=job;writeJobs(jobs);return job;}
function publicJob(job){const {statusUrl,responseUrl,remoteModelUrls,remoteThumbnailUrl,...safe}=job;safe.availableFormats=Object.keys(remoteModelUrls||{});return safe;}
function findVideoResult(value){const urls=[];function walk(node,key=''){if(!node)return;if(typeof node==='string'){if(/video|videos|mp4|webm/i.test(key)&&node.startsWith('https://'))urls.push(node);return;}if(Array.isArray(node)){for(const child of node)walk(child,key);return;}if(typeof node==='object')for(const [childKey,child]of Object.entries(node))walk(child,childKey);}walk(value);const url=urls.find(item=>{try{return ['v3.fal.media','v3b.fal.media','v3c.fal.media'].includes(new URL(item).hostname);}catch{return false;}});return url?{url,extension:/\.webm(?:$|\?)/i.test(url)?'webm':'mp4'}:null;}
async function pollJob(job){
  if(!['meshy','fal.ai'].includes(job.provider)||!['queued','in_progress'].includes(job.status))return job;
  try{
    if(job.provider==='meshy'){
      const task=await providerRegistry.meshy.getTask(job.providerTaskId);job.providerStatus=task.status;job.status=task.status==='SUCCEEDED'?'succeeded':task.status==='FAILED'||task.status==='CANCELED'?'failed':task.status==='PENDING'?'queued':'in_progress';if(Number.isFinite(task.progress))job.progress=task.progress;
      if(task.status==='FAILED'||task.status==='CANCELED')job.error=String(task.task_error?.message||`Meshy task ${task.status.toLowerCase()}.`).slice(0,500);
      if(task.status==='SUCCEEDED'){
        job.remoteModelUrls=task.model_urls||{};job.remoteThumbnailUrl=task.thumbnail_url||null;
        if(!job.resultAssets.some(asset=>asset.kind==='model'&&asset.format==='glb')&&task.model_urls?.glb){const asset=await downloadProviderFile(task.model_urls.glb,'meshy','glb');job.resultAssets.push({kind:'model',format:'glb',name:asset.name,url:asset.url});}
        if(task.thumbnail_url&&!job.resultAssets.some(asset=>asset.kind==='preview')){try{const asset=await downloadProviderFile(task.thumbnail_url,'meshy','png');job.resultAssets.push({kind:'preview',format:'png',name:asset.name,url:asset.url});}catch{}}
      }
      updateHealth('meshy-3d','verified',null);
    }else{
      const result=await providerRegistry.fal.getStatus(job.statusUrl,job.providerTaskId);job.providerStatus=result.status;job.status=result.status==='COMPLETED'?'succeeded':result.status==='IN_QUEUE'?'queued':'in_progress';if(result.error||result.error_type){job.status='failed';job.error=String(result.error||result.error_type).slice(0,500);}
      if(result.status==='COMPLETED'&&job.status!=='failed'&&!job.resultAssets.some(asset=>asset.kind==='video')){const output=await providerRegistry.fal.getResult(job.responseUrl,job.providerTaskId);const media=findVideoResult(output);if(!media)throw Object.assign(new Error('fal.ai completed, but its output did not contain a recognized video URL. Check the configured model schema.'),{providerState:'request-failed'});const asset=await downloadProviderFile(media.url,'fal',media.extension);job.resultAssets.push({kind:'video',format:media.extension,name:asset.name,url:asset.url});}
      updateHealth('fal-video','verified',null);
    }
  }catch(error){job.error=error.message;job.status=error.providerState==='quota-unavailable'?'quota-unavailable':'failed';updateHealth(job.provider==='meshy'?'meshy-3d':'fal-video',error.providerState||'request-failed',error.message);}
  upsertJob(job);return job;
}
async function createMeshyJob(body){
  const mode=body.mode==='refine'?'refine':'preview';if(!providerRegistry.meshy.apiKey)throw Object.assign(new Error('Meshy is not configured. Add MESHY_API_KEY to .env and restart the app.'),{status:503,providerState:'missing-key'});let operation,task;
  if(mode==='preview'){const prompt=String(body.prompt||'').trim();if(!prompt||prompt.length>2000)throw Object.assign(new Error('Enter a 1–2,000 character 3D object description.'),{status:400});operation='preview';task=await providerRegistry.meshy.createPreview(prompt);}
  else{const source=jobById(String(body.sourceJobId||''));if(!source||source.provider!=='meshy'||source.operation!=='preview'||source.status!=='succeeded')throw Object.assign(new Error('Refinement requires a completed Meshy preview job.'),{status:400});operation='refine';task=await providerRegistry.meshy.createRefine(source.providerTaskId);}
  const job=newJob('meshy',providerRegistry.meshy.model,operation,body.projectId);job.sourceJobId=mode==='refine'?body.sourceJobId:null;job.providerTaskId=task.result||task.id;if(!job.providerTaskId)throw Object.assign(new Error('Meshy did not return a task ID.'),{status:502,providerState:'request-failed'});updateHealth('meshy-3d','verified',null);recordUsage(operation==='preview'?'threePreviewCalls':'threeRefineCalls');upsertJob(job);return job;
}
async function createFalJob(body){
  if(!providerRegistry.fal.apiKey)throw Object.assign(new Error('fal.ai is not configured. Add FAL_KEY to .env and restart the app.'),{status:503,providerState:'missing-key'});const input=body.input;if(!input||typeof input!=='object'||Array.isArray(input)||JSON.stringify(input).length>100_000)throw Object.assign(new Error('Provide a valid model-specific JSON input object.'),{status:400});if(typeof input.prompt!=='string'||!input.prompt.trim())throw Object.assign(new Error('The model input must include a prompt string.'),{status:400});const clean={...input};
  if(body.referenceAsset){const asset=assetList().find(item=>item.name===String(body.referenceAsset));if(!asset||!asset.type.startsWith('image/'))throw Object.assign(new Error('Choose an image from the Asset Library as the motion reference.'),{status:400});const field=String(body.referenceField||'image_url');if(!/^[a-zA-Z][a-zA-Z0-9_]{0,50}$/.test(field))throw Object.assign(new Error('Reference image field name is invalid.'),{status:400});const bytes=fs.readFileSync(path.join(ASSETS,asset.name));clean[field]=`data:${asset.type};base64,${bytes.toString('base64')}`;}
  const submitted=await providerRegistry.fal.submit(clean);if(!submitted.request_id||!submitted.status_url||!submitted.response_url)throw Object.assign(new Error('fal.ai returned incomplete queue task information.'),{status:502,providerState:'request-failed'});providerRegistry.fal.validateTaskUrl(submitted.status_url,submitted.request_id,'/status');providerRegistry.fal.validateTaskUrl(submitted.response_url,submitted.request_id,'');const job=newJob('fal.ai',providerRegistry.fal.model,'video',body.projectId);job.providerTaskId=submitted.request_id;job.statusUrl=submitted.status_url;job.responseUrl=submitted.response_url;job.status=submitted.status==='IN_PROGRESS'?'in_progress':'queued';updateHealth('fal-video','verified',null);recordUsage('videoCalls');upsertJob(job);return job;
}
async function createAudio(req,res,kind){const usage=kind==='sound'?'soundCalls':'musicCalls';try{const body=await readBody(req,20_000),prompt=String(body.prompt||'').trim();if(!prompt||prompt.length>4000)throw Object.assign(new Error('Enter an audio prompt between 1 and 4,000 characters.'),{status:400});if(!providerRegistry.elevenlabs.apiKey)throw Object.assign(new Error('ElevenLabs is not configured. Add ELEVENLABS_API_KEY to .env and restart the app.'),{status:503,providerState:'missing-key'});let bytes,model;if(kind==='sound'){const duration=body.duration?Number(body.duration):undefined;if(duration!==undefined&&(!Number.isFinite(duration)||duration<0.5||duration>30))throw Object.assign(new Error('Sound duration must be between 0.5 and 30 seconds.'),{status:400});bytes=await providerRegistry.elevenlabs.sound(prompt,duration);model=providerRegistry.elevenlabs.soundModel;}else{const seconds=Number(body.duration||30);if(!Number.isFinite(seconds)||seconds<3||seconds>600)throw Object.assign(new Error('Music duration must be between 3 and 600 seconds.'),{status:400});bytes=await providerRegistry.elevenlabs.music(prompt,Math.round(seconds*1000),!!body.instrumental);model=providerRegistry.elevenlabs.musicModel;}const asset=saveAsset(`${Date.now()}-${crypto.randomBytes(5).toString('hex')}.mp3`,bytes);updateHealth(kind==='sound'?'elevenlabs-sound':'elevenlabs-music','verified',null);recordUsage(usage);return json(res,201,{asset,model});}catch(error){recordUsage(usage,true);updateHealth(kind==='sound'?'elevenlabs-sound':'elevenlabs-music',error.providerState||'request-failed',error.message);return fail(res,error.status||502,error.message||'ElevenLabs generation failed.',{providerState:error.providerState||'request-failed'});}}

async function api(req, res, url) {
  if (req.method === 'GET' && url.pathname === '/api/status') return json(res, 200, {app:'AI Game Studio',version:2,providers:catalog(),activeTextProvider:activeTextProvider(),usage:readUsage()});
  if (url.pathname==='/api/settings/text-provider'&&req.method==='PUT'){try{const body=await readBody(req,2000);setActiveTextProvider(String(body.provider||''));return json(res,200,{activeTextProvider:activeTextProvider()});}catch(error){return fail(res,error.status||400,error.message);}}
  if(url.pathname==='/api/jobs'&&req.method==='GET'){const jobs=readJobs();for(const job of jobs)if(['queued','in_progress'].includes(job.status))await pollJob(job);return json(res,200,{jobs:readJobs().map(publicJob)});}
  if(url.pathname==='/api/jobs/meshy'&&req.method==='POST'){try{const body=await readBody(req,20_000);const job=await createMeshyJob(body);return json(res,202,{job:publicJob(job)});}catch(error){recordUsage(error.providerState==='missing-key'?'threePreviewCalls':'threePreviewCalls',true);updateHealth('meshy-3d',error.providerState||'request-failed',error.message);return fail(res,error.status||502,error.message||'Meshy task could not be started.',{providerState:error.providerState||'request-failed'});}}
  if(url.pathname==='/api/jobs/fal'&&req.method==='POST'){try{const body=await readBody(req,12*1024*1024);const job=await createFalJob(body);return json(res,202,{job:publicJob(job)});}catch(error){recordUsage('videoCalls',true);updateHealth('fal-video',error.providerState||'request-failed',error.message);return fail(res,error.status||502,error.message||'fal.ai task could not be started.',{providerState:error.providerState||'request-failed'});}}
  if(url.pathname==='/api/audio/sound'&&req.method==='POST')return createAudio(req,res,'sound');
  if(url.pathname==='/api/audio/music'&&req.method==='POST')return createAudio(req,res,'music');
  const jobMatch=url.pathname.match(/^\/api\/jobs\/([^/]+)(?:\/(download))?$/);
  if(jobMatch){let id;try{id=decodeURIComponent(jobMatch[1]);if(!/^[a-f0-9-]{36}$/i.test(id))throw new Error('Invalid job ID.');}catch(error){return fail(res,400,error.message);}const job=jobById(id);if(!job)return fail(res,404,'Generation job not found.');if(req.method==='GET'){await pollJob(job);return json(res,200,{job:publicJob(job)});}if(req.method==='POST'&&jobMatch[2]==='download'){try{const body=await readBody(req,2000),format=String(body.format||'glb').toLowerCase();if(job.provider!=='meshy'||!job.remoteModelUrls?.[format])return fail(res,400,'That model format is not available for this job.');const existing=job.resultAssets.find(asset=>asset.kind==='model'&&asset.format===format);if(existing)return json(res,200,{asset:assetList().find(asset=>asset.name===existing.name)});const asset=await downloadProviderFile(job.remoteModelUrls[format],'meshy',format);job.resultAssets.push({kind:'model',format,name:asset.name,url:asset.url});upsertJob(job);return json(res,201,{asset});}catch(error){return fail(res,error.status||502,error.message||'Model download failed.');}}}
  if (url.pathname === '/api/projects' && req.method === 'GET') {
    const projects = fs.readdirSync(PROJECTS).filter(file => /^[a-f0-9-]{36}\.json$/i.test(file)).map(file => { try { const p=JSON.parse(fs.readFileSync(path.join(PROJECTS,file),'utf8')); return { id:p.id,name:p.name,createdAt:p.createdAt,updatedAt:p.updatedAt }; } catch { return null; } }).filter(Boolean).sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt));
    return json(res, 200, { projects });
  }
  if (url.pathname === '/api/projects' && req.method === 'POST') {
    try {
      const body = await readBody(req, 600_000); const now = new Date().toISOString();
      const project = { id:crypto.randomUUID(), name:String(body.name || 'Untitled world').trim().slice(0,100) || 'Untitled world', createdAt:now, updatedAt:now, files:{ 'index.html':typeof body.html === 'string' ? body.html.slice(0,300_000) : defaultGame }, messages:[], assets:[] };
      writeProject(project); return json(res, 201, { project });
    } catch(error) { return fail(res,error.status||400,error.message); }
  }
  const projectMatch = url.pathname.match(/^\/api\/projects\/([^/]+)$/);
  if (projectMatch) {
    let id; try { id=decodeURIComponent(projectMatch[1]); projectPath(id); } catch(error) { return fail(res,400,error.message); }
    if (req.method === 'GET') { try { return json(res,200,{project:readProject(id)}); } catch(error) { return fail(res,error.status||500,error.message); } }
    if (req.method === 'PUT') {
      try { const body=await readBody(req,600_000); const project=readProject(id); if(body.name!==undefined) project.name=String(body.name).trim().slice(0,100)||'Untitled world'; if(body.files && typeof body.files['index.html']==='string') project.files['index.html']=body.files['index.html'].slice(0,300_000); if(Array.isArray(body.messages)) project.messages=body.messages.slice(-100).map(m=>({role:m.role==='assistant'?'assistant':'user',content:String(m.content||'').slice(0,12000)})); writeProject(project); return json(res,200,{project}); } catch(error) { return fail(res,error.status||400,error.message); }
    }
    if (req.method === 'DELETE') { try { fs.unlinkSync(projectPath(id)); return json(res,200,{deleted:true}); } catch(error) { return fail(res,error.code==='ENOENT'?404:500,'Project could not be deleted.'); } }
  }
  if (url.pathname === '/api/chat' && req.method === 'POST') return handleChat(req,res);
  if (url.pathname === '/api/images' && req.method === 'POST') return handleImage(req,res);
  if (url.pathname === '/api/assets' && req.method === 'GET') return json(res,200,{assets:assetList()});
  if (url.pathname === '/api/assets' && req.method === 'POST') {
    try {
      const body=await readBody(req,12*1024*1024); const name=safeAssetName(body.name); const match=String(body.data||'').match(/^data:([\w.+/-]+);base64,([A-Za-z0-9+/=]+)$/);
      if(!match) return fail(res,400,'Upload must be a base64 data URL.');
      const ext=path.extname(name).toLowerCase(); if(!assetExtensions.has(ext)) return fail(res,415,'This asset type is not supported. Use images, video, audio, SVG, OBJ, GLB, GLTF, FBX, STL or USDZ.');
      const bytes=Buffer.from(match[2],'base64'); if(bytes.length>8*1024*1024) return fail(res,413,'Assets are limited to 8 MB.');
      fs.writeFileSync(path.join(ASSETS,name),bytes,{flag:'wx'}); return json(res,201,{asset:assetList().find(a=>a.name===name)});
    } catch(error) { return fail(res,error.code==='EEXIST'?409:error.status||400,error.code==='EEXIST'?'An asset with that filename already exists.':error.message); }
  }
  const assetMatch=url.pathname.match(/^\/api\/assets\/([^/]+)$/);
  if(assetMatch && req.method==='DELETE') { try { const name=safeAssetName(decodeURIComponent(assetMatch[1]));if(!assetList().some(asset=>asset.name===name))return fail(res,404,'Asset not found.');fs.unlinkSync(path.join(ASSETS,name));fs.writeFileSync(assetsIndexFile,JSON.stringify(readAssetNames().filter(item=>item!==name),null,2));return json(res,200,{deleted:true}); } catch(error) { return fail(res,error.code==='ENOENT'?404:400,'Asset not found or could not be removed.'); } }
  return fail(res,404,'API route not found.');
}

const defaultGameTail = `<main class="card"><div class="orb"></div><h1>A small world, just beginning.</h1><p>Click the star to make a wish.</p><button id="wish">✦ Make a wish</button><p id="count">0 wishes</p></main><script>let n=0;document.querySelector('#wish').onclick=()=>document.querySelector('#count').textContent=++n+' wishes';</script></html>`;
const defaultGame = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>New World</title><style>*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;background:radial-gradient(circle at 50% 35%,#254450,#111923 65%);color:#f5f2e9;font:16px system-ui}.card{text-align:center;padding:34px;max-width:480px}.orb{width:110px;height:110px;margin:0 auto 25px;border-radius:50%;background:radial-gradient(circle at 35% 30%,#fff4c5,#f4b876 28%,#9b5b81 62%,#243b64);box-shadow:0 0 60px #f8c07988;animation:float 3s ease-in-out infinite}@keyframes float{50%{transform:translateY(-12px)}}button{border:1px solid #ffffff55;background:#ffffff16;color:white;padding:12px 18px;border-radius:30px;cursor:pointer}#count{color:#eacb9a}</style>${defaultGameTail}`;

function safeStaticPath(pathname) {
  let decoded; try { decoded=decodeURIComponent(pathname); } catch { return null; }
  if (decoded === '/') decoded='/studio.html';
  const assetMatch=decoded.match(/^\/(?:assets|data\/assets)\/([^/\\]+)$/);
  if(assetMatch) return assetList().some(asset=>asset.name===assetMatch[1])?path.join(ROOT,assetMatch[1]):null;
  if(!['/studio.html','/studio.css','/studio.js','/studio-auth.js','/firebase-config.js'].includes(decoded)) return null;
  const absolute=path.resolve(ROOT, `.${decoded}`);
  if (!absolute.startsWith(ROOT + path.sep)) return null;
  return absolute;
}

async function handleStudio(req,res) {
  res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self' 'unsafe-inline' https://ajax.googleapis.com https://www.gstatic.com; worker-src 'self' blob:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self' https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://*.googleapis.com https://*.firebaseio.com; frame-src 'self' about: https://*.firebaseapp.com; object-src 'none'; base-uri 'self'; form-action 'self'");
  res.setHeader('Referrer-Policy','no-referrer');
  const url=new URL(req.url,`http://${req.headers.host||`${HOST}:${PORT}`}`);
  if(url.pathname.startsWith('/api/')) {
    const authorization=req.headers.authorization||'';
    let claims;
    try { claims=await verifyFirebaseToken(authorization.startsWith('Bearer ')?authorization.slice(7):''); }
    catch { return fail(res,503,'Sign-in verification is temporarily unavailable. Please retry.'); }
    if(!claims)return fail(res,401,'Sign in to WorldForge to use Studio.');
    if(!['GET','HEAD'].includes(req.method)) {
      const origin=req.headers.origin;
      if(origin) {
        let originHost;
        try { originHost=new URL(origin).host; } catch { return fail(res,403,'Invalid request origin.'); }
        if(originHost!==req.headers.host) return fail(res,403,'Cross-origin requests are not allowed.');
      }
    }
    try { return await api(req,res,url); } catch(error) { return fail(res,error.status||500,error.message||'Unexpected server error.'); }
  }
  if(url.pathname.startsWith('/assets/')||url.pathname.startsWith('/data/assets/')) {
    const cookie=(req.headers.cookie||'').split(';').map(part=>part.trim()).find(part=>part.startsWith('wf-studio-session='));
    let claims;try{claims=await verifyFirebaseToken(cookie?decodeURIComponent(cookie.slice('wf-studio-session='.length)):'');}catch{return fail(res,503,'Sign-in verification is temporarily unavailable. Please retry.');}
    if(!claims)return fail(res,401,'Sign in to WorldForge to access Studio assets.');
  }
  const file=safeStaticPath(url.pathname);
  if(!file) { res.writeHead(403).end('Forbidden'); return; }
  fs.stat(file,(error,stat)=>{
    if(error||!stat.isFile()) { res.writeHead(404).end('Not found'); return; }
    const contentType=mime[path.extname(file).toLowerCase()]||'application/octet-stream';
    const ext=path.extname(file).toLowerCase();
    const assetPolicy=ext==='.svg'?{'Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; sandbox"}:{};
    res.writeHead(200,{'Content-Type':contentType,'X-Content-Type-Options':'nosniff','Cache-Control':ext==='.html'?'no-cache':'public, max-age=300','Content-Length':stat.size,...assetPolicy});
    if(req.method==='HEAD') return res.end();
    fs.createReadStream(file).pipe(res);
  });
}

if (require.main === module) {
  const server = http.createServer(handleStudio);
  server.listen(PORT,HOST,()=>console.log(`AI Game Studio ready at http://${HOST}:${PORT}`));
}

module.exports = { handleStudio };

