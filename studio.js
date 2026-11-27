(() => {
  'use strict';
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  const state = { project:null, projects:[], assets:[], providers:[], usage:{textCalls:0,imageCalls:0,threePreviewCalls:0,threeRefineCalls:0,videoCalls:0,soundCalls:0,musicCalls:0,failedCalls:0,lastCallAt:null},activeTextProvider:'gemini',jobs:[],jobsTimer:null,jobsLoading:false,chatBusy:false,audio:null,recorder:null,recordTimer:null,modelRotation:{x:-23,y:35} };
  const fileMode = location.protocol === 'file:';
  const viewNames={dashboard:'Overview',editor:'Game editor',assets:'Asset library',image:'Image studio',three:'3D studio',video:'Video studio',audio:'Audio studio',models:'Model hub',usage:'Usage'};
  const starterHtml=`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>New World</title><style>*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;background:radial-gradient(circle at 50% 35%,#254450,#111923 65%);color:#f5f2e9;font:16px system-ui}.card{text-align:center;padding:34px;max-width:480px}.orb{width:110px;height:110px;margin:0 auto 25px;border-radius:50%;background:radial-gradient(circle at 35% 30%,#fff4c5,#f4b876 28%,#9b5b81 62%,#243b64);box-shadow:0 0 60px #f8c07988;animation:float 3s ease-in-out infinite}@keyframes float{50%{transform:translateY(-12px)}}button{border:1px solid #ffffff55;background:#ffffff16;color:white;padding:12px 18px;border-radius:30px;cursor:pointer}#count{color:#eacb9a}</style><main class="card"><div class="orb"></div><h1>A small world, just beginning.</h1><p>Click the star to make a wish.</p><button id="wish">✦ Make a wish</button><p id="count">0 wishes</p></main><script>let n=0;document.querySelector('#wish').onclick=()=>document.querySelector('#count').textContent=++n+' wishes';</script></html>`;
  let toastTimer;
  function toast(message, error=false) { const node=$('#toast'); node.textContent=message; node.classList.toggle('error',error); node.classList.add('show'); clearTimeout(toastTimer); toastTimer=setTimeout(()=>node.classList.remove('show'),4200); }
  function openLocalDb() {
    return new Promise((resolve,reject)=>{
      const request=indexedDB.open('worldforge-ai-game-studio',1);
      request.onupgradeneeded=()=>{
        const db=request.result;
        if(!db.objectStoreNames.contains('projects'))db.createObjectStore('projects',{keyPath:'id'});
        if(!db.objectStoreNames.contains('assets'))db.createObjectStore('assets',{keyPath:'name'});
        if(!db.objectStoreNames.contains('settings'))db.createObjectStore('settings');
      };
      request.onsuccess=()=>resolve(request.result); request.onerror=()=>reject(request.error||new Error('Browser storage could not be opened.'));
    });
  }
  async function localStore(store,mode,action) {
    const db=await openLocalDb();
    return new Promise((resolve,reject)=>{
      const tx=db.transaction(store,mode), result=action(tx.objectStore(store));
      tx.oncomplete=()=>{db.close();resolve(result?.result);};
      tx.onerror=()=>{db.close();reject(tx.error||new Error('Browser storage failed.'))};
      tx.onabort=()=>{db.close();reject(tx.error||new Error('Browser storage was unavailable.'))};
    });
  }
  async function localApi(url,options={}) {
    const method=(options.method||'GET').toUpperCase(), route=new URL(url,location.href).pathname;
    let payload={}; try { payload=options.body?JSON.parse(options.body):{}; } catch {}
    if(route==='/api/status'&&method==='GET') return {app:'AI Game Studio',version:2,activeTextProvider:'gemini',providers:[
      {id:'gemini-text',label:'Gemini · game generation and AI chat',provider:'Gemini',state:'needs-server',env:'GEMINI_API_KEY',model:'Node server required',implemented:true},
      {id:'openai-text',label:'OpenAI · alternative game generation and AI chat',provider:'OpenAI',state:'needs-server',env:'OPENAI_API_KEY',model:'Node server required',implemented:true},
      {id:'openai-image',label:'OpenAI · image generation',provider:'OpenAI',state:'needs-server',env:'OPENAI_API_KEY',model:'Node server required',implemented:true},
      {id:'meshy-3d',label:'Meshy · Text to 3D',provider:'Meshy',state:'needs-server',env:'MESHY_API_KEY',model:'Node server required',implemented:true},
      {id:'fal-video',label:'fal.ai · video generation',provider:'fal.ai',state:'needs-server',env:'FAL_KEY',model:'Node server required',implemented:true},
      {id:'elevenlabs-sound',label:'ElevenLabs · sound effects',provider:'ElevenLabs',state:'needs-server',env:'ELEVENLABS_API_KEY',model:'Node server required',implemented:true},
      {id:'elevenlabs-music',label:'ElevenLabs · music',provider:'ElevenLabs',state:'needs-server',env:'ELEVENLABS_API_KEY',model:'Node server required',implemented:true}
    ],usage:state.usage};
    if(route==='/api/projects'&&method==='GET') {
      const projects=await localStore('projects','readonly',store=>store.getAll());
      return {projects:projects.map(({id,name,createdAt,updatedAt})=>({id,name,createdAt,updatedAt})).sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt))};
    }
    if(route==='/api/projects'&&method==='POST') {
      const now=new Date().toISOString(), project={id:crypto.randomUUID(),name:String(payload.name||'Untitled world').slice(0,80),createdAt:now,updatedAt:now,files:{'index.html':String(payload.html||starterHtml)},messages:[]};
      await localStore('projects','readwrite',store=>store.put(project)); return {project};
    }
    const projectRoute=route.match(/^\/api\/projects\/([a-f0-9-]{36})$/);
    if(projectRoute&&method==='GET') {
      const project=await localStore('projects','readonly',store=>store.get(projectRoute[1]));
      if(!project)throw new Error('Project not found.'); return {project};
    }
    if(projectRoute&&method==='PUT') {
      const project=await localStore('projects','readonly',store=>store.get(projectRoute[1]));
      if(!project)throw new Error('Project not found.');
      project.name=String(payload.name||project.name).slice(0,80); project.files=payload.files||project.files; project.messages=payload.messages||project.messages; project.updatedAt=new Date().toISOString();
      await localStore('projects','readwrite',store=>store.put(project)); return {project};
    }
    if(route==='/api/assets'&&method==='GET') {
      const assets=await localStore('assets','readonly',store=>store.getAll()); return {assets:assets.sort((a,b)=>b.modifiedAt.localeCompare(a.modifiedAt))};
    }
    if(route==='/api/assets'&&method==='POST') {
      const name=String(payload.name||'asset').split(/[\\/]/).pop().replace(/[^a-zA-Z0-9._-]/g,'_').slice(0,100)||'asset';
      if(!/^data:[^;,]+;base64,/.test(payload.data||''))throw new Error('This file could not be read.');
      const asset={name,size:Math.floor(payload.data.length*.75),modifiedAt:new Date().toISOString(),type:payload.data.slice(5,payload.data.indexOf(';')),url:payload.data};
      await localStore('assets','readwrite',store=>store.put(asset)); return {asset};
    }
    const assetRoute=route.match(/^\/api\/assets\/(.+)$/);
    if(assetRoute&&method==='DELETE') { await localStore('assets','readwrite',store=>store.delete(decodeURIComponent(assetRoute[1]))); return {ok:true}; }
    if(route==='/api/chat'||route==='/api/images') throw new Error('AI generation needs the Node server and a configured provider key. Your local projects and editor work directly from this file.');
    throw new Error('This action is unavailable in direct-file mode.');
  }
  async function api(url,options={}) {
    if(fileMode)return localApi(url,options);
    let tokenGetter=window.WORLDFORGE_GET_STUDIO_TOKEN;
    for(let attempt=0;!tokenGetter&&attempt<200;attempt++){await new Promise(resolve=>setTimeout(resolve,25));tokenGetter=window.WORLDFORGE_GET_STUDIO_TOKEN;}
    if(!tokenGetter)throw new Error('Sign in to WorldForge to use Studio.');
    const token=await tokenGetter();
    const response=await fetch(url,{...options,headers:{...(options.body?{'Content-Type':'application/json'}:{}),...(options.headers||{}),Authorization:`Bearer ${token}`}});
    const body=await response.json().catch(()=>({}));
    if(!response.ok) throw new Error(body.error||`Request failed (${response.status}).`);
    return body;
  }
  function setView(name) {
    if(!viewNames[name]) return;
    $$('.view').forEach(view=>view.classList.toggle('active',view.id===`view-${name}`));
    $$('.nav-item[data-view]').forEach(button=>button.classList.toggle('active',button.dataset.view===name));
    $('#crumb').textContent=viewNames[name];
    if(name==='editor') refreshProjectSelect();
    if(name==='assets') loadAssets();
    if(name==='video') loadVideoSelect();
    if(name==='models'||name==='usage') refreshStatus();
    if(name==='dashboard'||name==='three'||name==='video') loadJobs();
    if(name==='three') renderMeshJobs();
    if(name==='dashboard') loadProjects();
  }
  async function refreshStatus() {
    try {
      const result=await api('/api/status'); state.providers=result.providers; state.usage=result.usage; state.activeTextProvider=result.activeTextProvider||'gemini'; $('#activeTextProvider').value=state.activeTextProvider;
      renderProviders(); renderUsage(); renderDashboardStats();
      const text=state.providers.find(p=>p.id===`${state.activeTextProvider}-text`);
      $('#textProviderHint').textContent=fileMode?'Browser-local editing is ready. Start the Node server and configure a text provider to enable AI code generation.':text?.state==='configured'?`Selected · ${text.provider} · ${text.model}. Access is verified only after a successful request.`:`${text?.provider||state.activeTextProvider} needs configuration. Set ${text?.env||'its API key'} in .env.`;
      $('#chatPill').textContent=fileMode?'NODE SERVER NEEDED FOR AI':text?.state==='configured'?`${text.provider.toUpperCase()} · ${text.model}`:`NEEDS ${text?.env||'KEY'}`;
      const imageProvider=state.providers.find(p=>p.id==='openai-image'); $('#imagePill').textContent=fileMode?'NODE SERVER NEEDED FOR AI':imageProvider?.state==='configured'?`KEY SET · ${imageProvider.model}`:`NEEDS ${imageProvider?.env||'OPENAI_API_KEY'}`;
      const pill=(id,providerId)=>{const p=state.providers.find(item=>item.id===providerId);$(id).textContent=fileMode?'NODE SERVER NEEDED':p?.state==='configured'?`KEY SET · ${p.model}`:`NEEDS ${p?.env||'SETUP'}`;};pill('#meshyPill','meshy-3d');pill('#falPill','fal-video');pill('#elevenPill','elevenlabs-sound');
      $('#providerStat').textContent=state.providers.filter(p=>p.state==='configured').length;
      $('#providerStatNote').textContent=`of ${state.providers.length} integrations have a key set`;
      $('#serverState').textContent=fileMode?'Browser-only mode':'Local server connected';
    } catch(error) { $('#serverState').textContent='Server unavailable'; $('#textProviderHint').textContent='Could not contact the local backend. Start the app with start.bat or node server.js.'; $('#chatPill').textContent='SERVER OFFLINE'; $('#imagePill').textContent='SERVER OFFLINE'; }
  }
  function renderProviders() {
    const target=$('#modelCards'); if(!state.providers.length) return;
    target.replaceChildren();
    const detail={
      'gemini-text':'Server-side Gemini Interactions API for game generation and chat.',
      'openai-text':'Optional server-side OpenAI Responses API for game generation and chat.',
      'openai-image':'Server-side OpenAI image generation adapter. Images are stored in your local asset library.',
      'meshy-3d':'Meshy preview jobs with explicit refinement and locally saved GLB output.',
      'fal-video':'Configured fal.ai queue endpoint with persisted status and local video output.',
      'elevenlabs-sound':'ElevenLabs sound effect audio saved in the local asset library.',
      'elevenlabs-music':'ElevenLabs music generation saved in the local asset library.'
    };
    state.providers.forEach(provider=>{
      const card=document.createElement('article'); card.className='model-card';
      const statusText=provider.verification==='verified'?'VERIFIED · LAST REQUEST SUCCEEDED':provider.verification==='invalid-key'?'INVALID KEY':provider.verification==='quota-unavailable'?'QUOTA / BILLING ISSUE':provider.verification==='request-failed'?'LAST REQUEST FAILED':provider.state==='configured'?'KEY SET · NOT VERIFIED':provider.state==='needs-settings'?`NEEDS ${provider.configurationNote||'SETUP'}`:provider.state==='needs-server'?'NODE SERVER REQUIRED':`NEEDS ${provider.env}`;
      card.innerHTML=`<div class="model-card-head"><div><h2></h2><span class="model-id"></span></div><span class="model-status"></span></div><p></p><div class="model-card-foot"></div>`;
      $('.model-card-head h2',card).textContent=provider.label;
      $('.model-id',card).textContent=provider.model?`Model · ${provider.model}`:provider.id;
      const badge=$('.model-status',card); badge.textContent=statusText; badge.classList.add(provider.state);
      $('.model-card p',card).textContent=detail[provider.id]||'';
      $('.model-card-foot',card).textContent=provider.verificationMessage|| (provider.state==='configured'?'Key is present on the local server; provider authentication is checked on request. Secret is not sent to the browser.':provider.state==='needs-server'?'Start the Node server to connect provider credentials securely.':provider.env?`Set ${provider.env} in .env and restart the server.`:'Check provider configuration.');
      target.append(card);
    });
  }
  async function loadProjects() {
    try { const result=await api('/api/projects'); state.projects=result.projects; renderProjectList(); refreshProjectSelect(); renderDashboardStats(); }
    catch(error) { $('#projectList').textContent=error.message; }
  }
  function renderProjectList() {
    const container=$('#projectList'); container.replaceChildren();
    if(!state.projects.length) { const empty=document.createElement('div'); empty.className='empty-card'; empty.textContent='No saved projects yet. Create a project to open the editor.'; container.append(empty); return; }
    state.projects.slice(0,6).forEach(project=>{
      const button=document.createElement('button'); button.className='project-row'; button.innerHTML='<span class="project-thumbnail">✦</span><span><strong></strong><small></small></span><span class="project-open">↗</span>';
      $('strong',button).textContent=project.name; $('small',button).textContent=`Edited ${new Date(project.updatedAt).toLocaleString()}`;
      button.addEventListener('click',()=>openProject(project.id)); container.append(button);
    });
  }
  async function refreshProjectSelect() {
    const select=$('#projectSelect'); const selected=state.project?.id||'';
    try { const result=await api('/api/projects'); state.projects=result.projects; select.replaceChildren(new Option('Select a project…','')); state.projects.forEach(project=>select.add(new Option(project.name,project.id))); select.value=selected; }
    catch { /* server status is presented in the sidebar */ }
  }
  async function createProject(name='Untitled world',html=starterHtml) {
    const result=await api('/api/projects',{method:'POST',body:JSON.stringify({name,html})});
    state.project=result.project; state.projects.unshift({id:result.project.id,name:result.project.name,updatedAt:result.project.updatedAt});
    setView('editor'); renderEditor(); await loadProjects(); toast('Project saved locally.'); return result.project;
  }
  async function openProject(id) {
    try { const result=await api(`/api/projects/${encodeURIComponent(id)}`); state.project=result.project; setView('editor'); renderEditor(); }
    catch(error) { toast(error.message,true); }
  }
  function renderEditor() {
    const p=state.project; const editor=$('#codeEditor');
    $('#projectName').value=p?.name||'No project selected';
    editor.value=p?.files?.['index.html']||''; editor.disabled=!p;
    $('#projectName').disabled=!p; $('#saveProject').disabled=!p; $('#runGame').disabled=!p; $('#downloadGame').disabled=!p;
    $('#saveState').textContent=p?`Saved · ${new Date(p.updatedAt).toLocaleTimeString()}`:'Select or create a project to begin';
    $('#projectSelect').value=p?.id||'';
    $('#chatMessages').replaceChildren();
    if(p?.messages?.length) p.messages.forEach(message=>appendMessage(message.role,message.content,false));
    else { const empty=document.createElement('div'); empty.className='chat-empty'; empty.textContent='Ask the AI editor for a game mechanic, visual change, or bug fix.'; $('#chatMessages').append(empty); }
    runPreview();
  }
  function runPreview() { if(!state.project) return; $('#gameFrame').srcdoc=$('#codeEditor').value; $('#saveState').textContent='Preview running · unsaved edits stay in the editor'; }
  async function saveProject() {
    if(!state.project) return;
    try {
      const result=await api(`/api/projects/${state.project.id}`,{method:'PUT',body:JSON.stringify({name:$('#projectName').value,files:{'index.html':$('#codeEditor').value},messages:state.project.messages||[]})});
      state.project=result.project; $('#saveState').textContent=`Saved · ${new Date(result.project.updatedAt).toLocaleTimeString()}`; await loadProjects(); refreshProjectSelect(); toast('Project saved to the local workspace.');
    } catch(error) { toast(error.message,true); }
  }
  function appendMessage(role,content,save=true,applyHtml=null) {
    const container=$('#chatMessages'); const empty=$('.chat-empty',container); if(empty) empty.remove();
    const node=document.createElement('div'); node.className=`message ${role}`; node.textContent=content;
    if(role==='assistant'&&applyHtml) { const button=document.createElement('button'); button.type='button'; button.textContent='Apply HTML to editor'; button.addEventListener('click',()=>{ $('#codeEditor').value=applyHtml; runPreview(); toast('Suggested code is in the editor. Save when ready.'); }); node.append(button); }
    container.append(node); container.scrollTop=container.scrollHeight;
    if(save&&state.project) { state.project.messages ||= []; state.project.messages.push({role,content}); }
  }
  function extractHtml(text) { const match=text.match(/```(?:html)?\s*([\s\S]*?)```/i); if(match) return match[1].trim(); if(/<!doctype\s+html|<html[\s>]/i.test(text)) return text.trim(); return null; }
  async function runChat(prompt,mode='chat') {
    const html=$('#codeEditor').value;
    const messages=state.project?.messages||[]; const history=mode==='chat'?messages.slice(-9,-1).slice(-8):[];
    return api('/api/chat',{method:'POST',body:JSON.stringify({prompt,mode,source:html,history})});
  }

  $$('.nav-item[data-view]').forEach(button=>button.addEventListener('click',()=>setView(button.dataset.view)));
  $$('[data-open-view]').forEach(button=>button.addEventListener('click',()=>setView(button.dataset.openView)));
  $('#newProject').addEventListener('click',()=>createProject());
  $('#newProjectTop').addEventListener('click',()=>createProject());
  $('#projectSelect').addEventListener('change',event=>event.target.value?openProject(event.target.value):(state.project=null,renderEditor()));
  $('#codeEditor').addEventListener('input',()=>$('#saveState').textContent='Unsaved changes');
  $('#projectName').addEventListener('input',()=>$('#saveState').textContent='Unsaved changes');
  $('#saveProject').addEventListener('click',saveProject);
  $('#runGame').addEventListener('click',runPreview);
  $('#refreshPreview').addEventListener('click',runPreview);
  $('#downloadGame').addEventListener('click',()=>{
    if(!state.project) return; const blob=new Blob([$('#codeEditor').value],{type:'text/html'}); const link=document.createElement('a'); link.href=URL.createObjectURL(blob); link.download=`${state.project.name.replace(/[^a-z0-9_-]+/gi,'-')||'world'}.html`; link.click(); setTimeout(()=>URL.revokeObjectURL(link.href),1000);
  });
  $('#ideaPrompt').addEventListener('input',()=>$('#ideaCount').textContent=`${$('#ideaPrompt').value.length} / 3000`);
  $('#ideaForm').addEventListener('submit',async event=>{
    event.preventDefault(); const prompt=$('#ideaPrompt').value.trim(); if(!prompt)return;
    const selected=state.providers.find(p=>p.id===`${state.activeTextProvider}-text`);if(!fileMode&&!window.confirm(`Send this idea to ${selected?.provider||state.activeTextProvider} using ${selected?.model||'the selected model'}? This may incur provider charges.`))return;
    const button=$('#generateGame'); button.disabled=true; button.textContent='Creating project…';
    try {
      await createProject(prompt.slice(0,48),starterHtml);
      button.textContent='Generating with provider…';
      const result=await runChat(prompt,'generate');
      $('#codeEditor').value=result.text; runPreview(); await saveProject();
      toast(`Game code generated by ${result.model} and saved.`);
    } catch(error) { toast(error.message,true); if(state.project) setView('editor'); }
    finally { button.disabled=false; button.innerHTML='Generate game <span>↗</span>'; }
  });
  $('#chatForm').addEventListener('submit',async event=>{
    event.preventDefault(); if(!state.project) return toast('Create or select a project before chatting.',true);
    if(state.chatBusy)return;
    const input=$('#chatInput'); const prompt=input.value.trim(); if(!prompt)return; input.value='';
    const selected=state.providers.find(p=>p.id===`${state.activeTextProvider}-text`);if(!fileMode&&!window.confirm(`Send this message and recent project context to ${selected?.provider||state.activeTextProvider} using ${selected?.model||'the selected model'}? This may incur provider charges.`)){input.value=prompt;return;}
    appendMessage('user',prompt); state.chatBusy=true;
    const send=$('button[type="submit"]',event.currentTarget); send.disabled=true;
    const waiting=document.createElement('div'); waiting.className='message assistant'; waiting.textContent='Waiting for the configured provider…'; $('#chatMessages').append(waiting);
    try { const result=await runChat(prompt); waiting.remove(); appendMessage('assistant',result.text,true,extractHtml(result.text)); }
    catch(error) { waiting.remove(); appendMessage('assistant',`Provider request failed: ${error.message}`,true); }
    finally { state.chatBusy=false; send.disabled=false; await saveProject(); }
  });

  async function loadAssets() {
    try { const result=await api('/api/assets'); state.assets=result.assets; renderAssets(); renderDashboardStats(); loadVideoSelect(); }
    catch(error) { $('#assetGrid').textContent=error.message; }
  }
  function renderDashboardStats() { $('#projectStat').textContent=state.projects.length; $('#assetStat').textContent=state.assets.length; }
  function fileKind(asset) { if(asset.type.startsWith('image/'))return 'image'; if(asset.type.startsWith('video/'))return 'video'; if(asset.type.startsWith('audio/'))return 'audio'; if(/model\/gltf|model\/stl|\.glb$|\.gltf$/i.test(`${asset.type} ${asset.name}`))return 'model';return 'file'; }
  function renderAssets() {
    const grid=$('#assetGrid'); grid.replaceChildren(); $('#assetCountLabel').textContent=`${state.assets.length} ${state.assets.length===1?'file':'files'}`;
    if(!state.assets.length) { const empty=document.createElement('div'); empty.className='empty-card'; empty.textContent='Your library is empty. Upload a file or generate an image.'; grid.append(empty); return; }
    state.assets.forEach(asset=>{
      const card=document.createElement('article'); card.className='asset-card';
      const preview=document.createElement('div'); preview.className='asset-preview'; const kind=fileKind(asset);
      if(kind==='image') { const img=document.createElement('img'); img.src=asset.url; img.alt=asset.name; preview.append(img); }
      else if(kind==='video') { const video=document.createElement('video'); video.src=asset.url; video.muted=true; video.preload='metadata'; preview.append(video); }
      else if(kind==='model'&&asset.name.toLowerCase().endsWith('.glb')){const viewer=document.createElement('model-viewer');viewer.src=asset.url;viewer.setAttribute('camera-controls','');viewer.setAttribute('auto-rotate','');preview.append(viewer);}
      else preview.textContent=kind==='audio'?'♫':'◇';
      const info=document.createElement('div'); info.className='asset-info'; const name=document.createElement('strong'); name.title=asset.name; name.textContent=asset.name; const details=document.createElement('small'); details.textContent=`${asset.type.split('/').pop()} · ${formatBytes(asset.size)}`;
      const actions=document.createElement('div'); actions.className='asset-actions'; const link=document.createElement('a'); link.href=asset.url; link.download=asset.name; link.textContent='Download ↓'; const del=document.createElement('button'); del.textContent='Remove'; del.addEventListener('click',()=>deleteAsset(asset.name)); actions.append(link,del); info.append(name,details,actions); card.append(preview,info); grid.append(card);
    });
  }
  function formatBytes(bytes) { if(bytes<1024)return `${bytes} B`; if(bytes<1024*1024)return `${(bytes/1024).toFixed(1)} KB`; return `${(bytes/1024/1024).toFixed(1)} MB`; }
  async function uploadFile(file) {
    const data=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(new Error(`Could not read ${file.name}.`));reader.readAsDataURL(file);});
    await api('/api/assets',{method:'POST',body:JSON.stringify({name:file.name,data})});
  }
  $('#assetUpload').addEventListener('change',async event=>{
    const files=[...event.target.files]; if(!files.length)return;
    for(const file of files) { try { await uploadFile(file); } catch(error) { toast(`${file.name}: ${error.message}`,true); } }
    event.target.value=''; await loadAssets(); toast('Upload processing finished.');
  });
  async function deleteAsset(name) { try { await api(`/api/assets/${encodeURIComponent(name)}`,{method:'DELETE'}); await loadAssets(); toast('Asset removed from local storage.'); } catch(error) { toast(error.message,true); } }
  $('#refreshAssets').addEventListener('click',loadAssets);

  $('#saveTextProvider').addEventListener('click',async()=>{try{const result=await api('/api/settings/text-provider',{method:'PUT',body:JSON.stringify({provider:$('#activeTextProvider').value})});state.activeTextProvider=result.activeTextProvider;await refreshStatus();toast(`Text provider set to ${result.activeTextProvider}.`);}catch(error){toast(error.message,true);}});
  async function loadJobs(){if(fileMode||state.jobsLoading)return;state.jobsLoading=true;try{const result=await api('/api/jobs');state.jobs=result.jobs;renderJobs();renderMeshJobs();const pending=state.jobs.some(job=>['queued','in_progress'].includes(job.status));if(pending&&!state.jobsTimer)state.jobsTimer=setInterval(()=>loadJobs(),5000);if(!pending&&state.jobsTimer){clearInterval(state.jobsTimer);state.jobsTimer=null;}}catch(error){$('#jobList').textContent=error.message;}finally{state.jobsLoading=false;}}
  function renderJobs(){const list=$('#jobList');if(!list)return;list.replaceChildren();if(!state.jobs.length){const empty=document.createElement('div');empty.className='empty-card';empty.textContent='No AI generation jobs yet.';list.append(empty);return;}state.jobs.slice(0,12).forEach(job=>{const row=document.createElement('article');row.className='job-row';const title=document.createElement('strong');title.textContent=`${job.provider} · ${job.operation} · ${job.model}`;const meta=document.createElement('small');meta.textContent=`${job.status.toUpperCase()}${job.progress!=null?` · ${job.progress}%`:''} · ${new Date(job.createdAt).toLocaleString()}`;row.append(title,meta);if(job.error){const error=document.createElement('p');error.textContent=job.error;row.append(error);}for(const asset of job.resultAssets||[]){const link=document.createElement('a');link.href=asset.url;link.download=asset.name;link.textContent=`Download ${asset.format.toUpperCase()} ↓`;row.append(link);}list.append(row);});}
  function renderMeshJobs(){const target=$('#meshResult');if(!target)return;target.replaceChildren();const jobs=state.jobs.filter(job=>job.provider==='meshy').slice(0,5);target.hidden=!jobs.length;if(!jobs.length)return;jobs.forEach(job=>{const row=document.createElement('article');row.className='job-row';const heading=document.createElement('strong');heading.textContent=`${job.operation.toUpperCase()} · ${job.status.toUpperCase()}${job.progress!=null?` · ${job.progress}%`:''}`;row.append(heading);if(job.error){const error=document.createElement('p');error.textContent=job.error;row.append(error);}if(job.status==='succeeded'&&job.operation==='preview'&&!state.jobs.some(item=>item.sourceJobId===job.id&&item.operation==='refine')){const refine=document.createElement('button');refine.className='button button-accent';refine.textContent='Refine this preview';refine.addEventListener('click',()=>startMeshyRefine(job));row.append(refine);}for(const asset of job.resultAssets||[]){if(asset.kind==='preview'){const img=document.createElement('img');img.src=asset.url;img.alt='Generated model preview';img.className='job-thumbnail';row.append(img);}if(asset.kind==='model'){const viewer=document.createElement('model-viewer');viewer.src=asset.url;viewer.setAttribute('camera-controls','');viewer.setAttribute('auto-rotate','');viewer.setAttribute('shadow-intensity','1');viewer.className='generated-model-viewer';row.append(viewer);const link=document.createElement('a');link.href=asset.url;link.download=asset.name;link.textContent='Download GLB ↓';row.append(link);}}target.append(row);});}
  async function startMeshyRefine(job){const model=state.providers.find(p=>p.id==='meshy-3d')?.model||'Meshy';if(!window.confirm(`Send this preview to ${model} for refinement? This is a separate credit-consuming task.`))return;try{await api('/api/jobs/meshy',{method:'POST',body:JSON.stringify({mode:'refine',sourceJobId:job.id,projectId:state.project?.id})});await loadJobs();await refreshStatus();}catch(error){toast(error.message,true);}}
  $('#refreshJobs').addEventListener('click',loadJobs);
  $('#meshyForm').addEventListener('submit',async event=>{event.preventDefault();if(fileMode)return toast('AI generation needs the Node server.',true);const model=state.providers.find(p=>p.id==='meshy-3d')?.model||'Meshy';if(!window.confirm(`Send this 3D prompt to ${model} for a preview? This may consume Meshy credits.`))return;const button=$('#meshyGenerate');button.disabled=true;try{await api('/api/jobs/meshy',{method:'POST',body:JSON.stringify({mode:'preview',prompt:$('#meshyPrompt').value.trim(),projectId:state.project?.id})});toast('Meshy preview task started.');await loadJobs();await refreshStatus();}catch(error){toast(error.message,true);}finally{button.disabled=false;}});
  $('#videoForm').addEventListener('submit',async event=>{event.preventDefault();if(fileMode)return toast('AI generation needs the Node server.',true);let options={};try{options=JSON.parse($('#videoOptions').value||'{}');if(!options||Array.isArray(options)||typeof options!=='object')throw new Error();}catch{return toast('Model-specific options must be a JSON object.',true);}const input={...options,prompt:$('#videoPrompt').value.trim()};const reference=$('#videoReference').value;const model=state.providers.find(p=>p.id==='fal-video')?.model||'fal.ai model';if(!window.confirm(`Send this request${reference?' and selected image':''} to ${model}? It may incur charges, and the image will be sent to fal.ai.`))return;const button=$('#videoGenerate');button.disabled=true;try{await api('/api/jobs/fal',{method:'POST',body:JSON.stringify({input,referenceAsset:reference,referenceField:$('#videoReferenceField').value.trim(),projectId:state.project?.id})});toast('Video generation queued.');await loadJobs();await refreshStatus();}catch(error){toast(error.message,true);}finally{button.disabled=false;}});
  $('#audioAiMode').addEventListener('change',()=>{const music=$('#audioAiMode').value==='music';$('#audioAiDuration').min=music?'3':'0.5';$('#audioAiDuration').max=music?'600':'30';$('#audioInstrumental').parentElement.hidden=!music;});
  $('#audioAiForm').addEventListener('submit',async event=>{event.preventDefault();if(fileMode)return toast('AI generation needs the Node server.',true);const kind=$('#audioAiMode').value;const provider=state.providers.find(p=>p.id===`elevenlabs-${kind}`);if(!window.confirm(`Send this prompt to ElevenLabs using ${provider?.model||kind}? This may consume credits or require a paid plan.`))return;const button=$('#audioAiGenerate');button.disabled=true;try{const result=await api(`/api/audio/${kind}`,{method:'POST',body:JSON.stringify({prompt:$('#audioAiPrompt').value.trim(),duration:Number($('#audioAiDuration').value),instrumental:$('#audioInstrumental').checked})});$('#audioAiPreview').src=result.asset.url;$('#audioAiDownload').href=result.asset.url;$('#audioAiDownload').download=result.asset.name;$('#audioAiResult').hidden=false;await loadAssets();await refreshStatus();toast(`Audio generated and saved · ${result.model}.`);}catch(error){toast(error.message,true);await refreshStatus();}finally{button.disabled=false;}});

  $('#imageForm').addEventListener('submit',async event=>{
    event.preventDefault(); const button=$('#makeImage'); button.disabled=true; button.textContent='Contacting provider…'; $('#imageResultMeta').textContent='Waiting for provider';
    if(!window.confirm(`Send this prompt to OpenAI using ${state.providers.find(p=>p.id==='openai-image')?.model||'the configured image model'}? This may incur provider charges.`)){button.disabled=false;button.innerHTML='Generate image <span>↗</span>';return;}
    try {
      const result=await api('/api/images',{method:'POST',body:JSON.stringify({prompt:$('#imagePrompt').value.trim(),size:$('#imageStyle').value,quality:$('#imageQuality').value,outputFormat:$('#imageFormat').value})});
      const image=document.createElement('img'); image.src=result.asset.url; image.alt=$('#imagePrompt').value.trim(); $('#imageResult').replaceChildren(image); $('#imageResultMeta').textContent=`Saved · ${result.model}`;$('#imageDownload').href=result.asset.url;$('#imageDownload').download=result.asset.name;$('#imageDownload').hidden=false;await loadAssets(); toast('Image generated and saved to your library.'); await refreshStatus();
    } catch(error) { $('#imageResultMeta').textContent='Provider unavailable'; toast(error.message,true); await refreshStatus(); }
    finally { button.disabled=false; button.innerHTML='Generate image <span>↗</span>'; }
  });

  function updateShape() {
    const shape=$('#shapePreview'); const type=$('#shapeType').value; shape.className=`shape-cube ${type}`; shape.style.setProperty('--shape',$('#shapeColor').value); shape.style.setProperty('--scale',$('#shapeScale').value); shape.style.transform=`scale(calc(var(--scale,1) * 1)) rotateX(${state.modelRotation.x}deg) rotateY(${state.modelRotation.y}deg)`; $('#scaleValue').textContent=Number($('#shapeScale').value).toFixed(1);
  }
  $('#shapeType').addEventListener('change',updateShape); $('#shapeColor').addEventListener('input',updateShape); $('#shapeScale').addEventListener('input',updateShape);
  const stage=$('#modelStage'); let drag=null;
  stage.addEventListener('pointerdown',event=>{drag={x:event.clientX,y:event.clientY};stage.classList.add('dragging');stage.setPointerCapture(event.pointerId);});
  stage.addEventListener('pointermove',event=>{if(!drag)return;state.modelRotation.y+=(event.clientX-drag.x)*.7;state.modelRotation.x-=(event.clientY-drag.y)*.7;drag={x:event.clientX,y:event.clientY};updateShape();});
  ['pointerup','pointercancel'].forEach(type=>stage.addEventListener(type,()=>{drag=null;stage.classList.remove('dragging');}));
  function objFor(type) {
    let vertices=[],faces=[];
    if(type==='cube') { vertices=[[-1,-1,-1],[1,-1,-1],[1,1,-1],[-1,1,-1],[-1,-1,1],[1,-1,1],[1,1,1],[-1,1,1]]; faces=[[1,4,3,2],[5,6,7,8],[1,2,6,5],[2,3,7,6],[3,4,8,7],[4,1,5,8]]; }
    if(type==='pyramid') { vertices=[[-1,-1,-1],[1,-1,-1],[1,-1,1],[-1,-1,1],[0,1,0]]; faces=[[1,4,3,2],[1,2,5],[2,3,5],[3,4,5],[4,1,5]]; }
    if(type==='sphere') {
      const rings=12,segments=20; vertices.push([0,1,0]);
      for(let r=1;r<rings;r++){const phi=Math.PI*r/rings;for(let s=0;s<segments;s++){const theta=2*Math.PI*s/segments;vertices.push([Math.sin(phi)*Math.cos(theta),Math.cos(phi),Math.sin(phi)*Math.sin(theta)]);}}
      const bottom=vertices.length+1;vertices.push([0,-1,0]);
      for(let s=0;s<segments;s++)faces.push([1,2+s,2+(s+1)%segments]);
      for(let r=0;r<rings-2;r++)for(let s=0;s<segments;s++){const a=2+r*segments+s,b=2+r*segments+(s+1)%segments,c=b+segments,d=a+segments;faces.push([a,d,c,b]);}
      const base=2+(rings-2)*segments;for(let s=0;s<segments;s++)faces.push([bottom,base+(s+1)%segments,base+s]);
    }
    const scale=Number($('#shapeScale').value); const color=$('#shapeColor').value;
    return `# Worldforge AI Game Studio primitive export\n# Shape: ${type}; display color: ${color}\no Worldforge_${type}\n${vertices.map(v=>`v ${(v[0]*scale).toFixed(5)} ${(v[1]*scale).toFixed(5)} ${(v[2]*scale).toFixed(5)}`).join('\n')}\n${faces.map(f=>`f ${f.join(' ')}`).join('\n')}\n`;
  }
  $('#exportObj').addEventListener('click',()=>{const type=$('#shapeType').value;const blob=new Blob([objFor(type)],{type:'text/plain'});const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=`worldforge-${type}.obj`;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);toast('OBJ mesh exported.');});

  function loadVideoSelect() {
    const select=$('#videoAsset'); if(!select)return;
    const chosen=select.value; select.replaceChildren(new Option('Choose a video asset…',''));
    state.assets.filter(asset=>asset.type.startsWith('video/')).forEach(asset=>select.add(new Option(asset.name,asset.url)));
    if([...select.options].some(option=>option.value===chosen))select.value=chosen;
    const imageSelect=$('#videoReference');if(imageSelect){const selected=imageSelect.value;imageSelect.replaceChildren(new Option('No reference image · text-to-video',''));state.assets.filter(asset=>asset.type.startsWith('image/')).forEach(asset=>imageSelect.add(new Option(asset.name,asset.name)));if([...imageSelect.options].some(option=>option.value===selected))imageSelect.value=selected;}
  }
  $('#videoAsset').addEventListener('change',event=>{const video=$('#videoPreview');video.src=event.target.value||'';video.hidden=!event.target.value;$('#videoHint').hidden=!!event.target.value;if(event.target.value)video.load();});

  async function getAudioContext() { if(!state.audio) { const AudioCtx=window.AudioContext||window.webkitAudioContext; if(!AudioCtx)throw new Error('Web Audio is not supported in this browser.'); state.audio={context:new AudioCtx(),nodes:[],destination:null,recording:false}; } if(state.audio.context.state==='suspended')await state.audio.context.resume(); return state.audio; }
  async function startTone(destination=null) {
    const audio=await getAudioContext(); audio.nodes.forEach(node=>{try{node.stop();}catch{}}); audio.nodes=[];
    const frequency=Number($('#audioNote').value), volume=Number($('#audioVolume').value)/100;
    const gain=audio.context.createGain(); gain.gain.value=volume; gain.connect(destination||audio.context.destination);
    const osc=audio.context.createOscillator(); osc.type='sine'; osc.frequency.value=frequency; osc.connect(gain); osc.start();
    const overtone=audio.context.createOscillator(); const overtoneGain=audio.context.createGain(); overtone.type='triangle'; overtone.frequency.value=frequency*1.5; overtoneGain.gain.value=volume*.16; overtone.connect(overtoneGain); overtoneGain.connect(destination||audio.context.destination); overtone.start();
    audio.nodes=[osc,overtone]; $('#audioPlay').disabled=true;$('#audioStop').disabled=false;$('#soundOrb').classList.add('playing');$('#audioState').textContent=`PLAYING · ${frequency} HZ`;
  }
  function stopTone() { if(!state.audio)return; state.audio.nodes.forEach(node=>{try{node.stop();}catch{}});state.audio.nodes=[];$('#audioPlay').disabled=false;$('#audioStop').disabled=true;$('#soundOrb').classList.remove('playing');if(!state.audio.recording)$('#audioState').textContent='READY WHEN YOU ARE'; }
  $('#audioVolume').addEventListener('input',()=>$('#volumeValue').textContent=`${$('#audioVolume').value}%`);
  $('#audioPlay').addEventListener('click',()=>startTone().catch(error=>toast(error.message,true)));
  $('#audioStop').addEventListener('click',stopTone);
  $('#recordAudio').addEventListener('click',async()=>{
    if(!window.MediaRecorder) return toast('MediaRecorder is unavailable in this browser.',true);
    const button=$('#recordAudio'); button.disabled=true; $('#audioDownload').hidden=true;
    try {
      const audio=await getAudioContext(); const dest=audio.context.createMediaStreamDestination(); audio.destination=dest; await startTone(dest);
      const recorder=new MediaRecorder(dest.stream); const chunks=[]; state.recorder=recorder; audio.recording=true;
      recorder.ondataavailable=event=>{if(event.data.size)chunks.push(event.data);};
      recorder.onstop=()=>{const blob=new Blob(chunks,{type:recorder.mimeType||'audio/webm'});const link=$('#audioDownload');if(link.href.startsWith('blob:'))URL.revokeObjectURL(link.href);link.href=URL.createObjectURL(blob);link.hidden=false;audio.recording=false;state.recorder=null;stopTone();button.disabled=false;$('#audioState').textContent='RECORDING READY · DOWNLOAD BELOW';};
      recorder.start(); $('#audioState').textContent='RECORDING · 5 SECONDS'; state.recordTimer=setTimeout(()=>{if(recorder.state==='recording')recorder.stop();},5000);
    } catch(error) { button.disabled=false;toast(error.message,true); }
  });

  function renderUsage() {
    const u=state.usage; $('#textUsage').textContent=u.textCalls||0;$('#imageUsage').textContent=u.imageCalls||0;$('#previewUsage').textContent=u.threePreviewCalls||0;$('#refineUsage').textContent=u.threeRefineCalls||0;$('#videoUsage').textContent=u.videoCalls||0;$('#soundUsage').textContent=u.soundCalls||0;$('#musicUsage').textContent=u.musicCalls||0;$('#failedUsage').textContent=u.failedCalls||0;
    $('#textMeterLabel').textContent=`${u.textCalls||0} requests`;$('#imageMeterLabel').textContent=`${u.imageCalls||0} requests`;
    $('#textMeter').style.width=`${Math.min(100,(u.textCalls||0)*5)}%`;$('#imageMeter').style.width=`${Math.min(100,(u.imageCalls||0)*5)}%`;
    $('#lastCall').textContent=u.lastCallAt?`Last provider call · ${new Date(u.lastCallAt).toLocaleString()}`:'No provider calls recorded.';
  }
  $('#refreshStatus').addEventListener('click',refreshStatus);$('#refreshModels').addEventListener('click',refreshStatus);$('#refreshUsage').addEventListener('click',refreshStatus);
  updateShape(); refreshStatus(); loadProjects(); loadAssets(); renderEditor();
})();
