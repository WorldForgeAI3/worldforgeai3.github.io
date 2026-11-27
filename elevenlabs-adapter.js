'use strict';
const { classifyProviderError }=require('./provider-common');
class ElevenLabsAdapter {
  constructor(env=process.env,fetchImpl=global.fetch){this.apiKey=env.ELEVENLABS_API_KEY||'';this.soundModel=env.ELEVENLABS_SOUND_MODEL||'eleven_text_to_sound_v3';this.musicModel=env.ELEVENLABS_MUSIC_MODEL||'music_v2_5';this.fetch=fetchImpl;}
  async request(path,body,timeoutMs=180000){
    let response;try{response=await this.fetch(`https://api.elevenlabs.io${path}`,{method:'POST',headers:{'xi-api-key':this.apiKey,'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(timeoutMs)});}catch(error){throw Object.assign(new Error(error?.name==='TimeoutError'?'ElevenLabs request timed out.':'ElevenLabs could not be reached.'),{status:504,providerState:'request-failed'});}
    if(!response.ok){const body=await response.json().catch(()=>({}));throw classifyProviderError(response.status,body,'ElevenLabs');}
    const bytes=Buffer.from(await response.arrayBuffer());if(!bytes.length)throw Object.assign(new Error('ElevenLabs returned an empty audio result.'),{status:502,providerState:'request-failed'});return bytes;
  }
  sound(text,durationSeconds){const body={text,model_id:this.soundModel,output_format:'mp3_44100_128'};if(durationSeconds)body.duration_seconds=durationSeconds;return this.request('/v1/sound-generation?output_format=mp3_44100_128',body);}
  music(prompt,musicLengthMs,forceInstrumental){return this.request('/v1/music?output_format=mp3_48000_192',{prompt,model_id:this.musicModel,music_length_ms:musicLengthMs,force_instrumental:forceInstrumental});}
}
module.exports={ElevenLabsAdapter};
