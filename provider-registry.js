'use strict';
const { OpenAIAdapter } = require('./openai-adapter');
const { GeminiAdapter } = require('./gemini-adapter');
const { MeshyAdapter } = require('./meshy-adapter');
const { FalAdapter } = require('./fal-adapter');
const { ElevenLabsAdapter } = require('./elevenlabs-adapter');

function createProviderRegistry(env=process.env,fetchImpl=global.fetch) {
  const openai=new OpenAIAdapter(env,fetchImpl), gemini=new GeminiAdapter(env,fetchImpl), meshy=new MeshyAdapter(env,fetchImpl), fal=new FalAdapter(env,fetchImpl), elevenlabs=new ElevenLabsAdapter(env,fetchImpl);
  const activeTextProvider=['gemini','openai'].includes(String(env.ACTIVE_TEXT_PROVIDER||'gemini').toLowerCase())?String(env.ACTIVE_TEXT_PROVIDER||'gemini').toLowerCase():'gemini';
  const definitions=[
    {id:'gemini-text',label:'Gemini · game generation and AI chat',provider:'Gemini',feature:'Game generation and AI chat',key:'GEMINI_API_KEY',model:gemini.model,configured:!!gemini.apiKey,implemented:true,mayCharge:true},
    {id:'openai-text',label:'OpenAI · alternative game generation and AI chat',provider:'OpenAI',feature:'Alternative game generation and AI chat',key:'OPENAI_API_KEY',model:openai.textModel,configured:!!openai.apiKey,implemented:true,mayCharge:true},
    {id:'openai-image',label:'OpenAI · image generation',provider:'OpenAI',feature:'Image generation',key:'OPENAI_API_KEY',model:openai.imageModel,configured:!!openai.apiKey,implemented:true,mayCharge:true},
    {id:'meshy-3d',label:'Meshy · Text to 3D',provider:'Meshy',feature:'Text to 3D preview and refine',key:'MESHY_API_KEY',model:meshy.model,configured:!!meshy.apiKey,implemented:true,mayCharge:true},
    {id:'fal-video',label:'fal.ai · video generation',provider:'fal.ai',feature:'Configured video model endpoint',key:'FAL_KEY',model:fal.model||'Not configured',configured:!!fal.apiKey&&!!fal.model,implemented:true,mayCharge:true,configurationNote:fal.apiKey&&!fal.model?'FAL_VIDEO_MODEL is missing':!fal.apiKey?'':'Endpoint model ID must be documented by fal.ai'},
    {id:'elevenlabs-sound',label:'ElevenLabs · sound effects',provider:'ElevenLabs',feature:'Sound effects',key:'ELEVENLABS_API_KEY',model:elevenlabs.soundModel,configured:!!elevenlabs.apiKey,implemented:true,mayCharge:true},
    {id:'elevenlabs-music',label:'ElevenLabs · music',provider:'ElevenLabs',feature:'Background music',key:'ELEVENLABS_API_KEY',model:elevenlabs.musicModel,configured:!!elevenlabs.apiKey,implemented:true,mayCharge:true}
  ];
  return {openai,gemini,meshy,fal,elevenlabs,activeTextProvider,definitions};
}
module.exports={createProviderRegistry};
