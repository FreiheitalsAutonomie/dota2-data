import {appendFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
const SERVICE='https://dota2-data.death1never1die.chatgpt.site/api/service/match-jobs';
export function retryDelay(header,now=Date.now()){
  if(!header)return 600000;
  const seconds=Number(header);return Math.max(60000,Math.min(86400000,Number.isFinite(seconds)?seconds*1000:Date.parse(header)-now||600000));
}
export async function fetchData(path,fetcher=fetch){
  if(!/^matches\/[1-9]\d{0,15}$|^constants\/heroes$/.test(path))throw Error('Invalid path');
  let response;
  try{response=await fetcher('https://api.opendota.com/api/'+path,{headers:{Accept:'application/json'},redirect:'manual',signal:AbortSignal.timeout(45000)});}catch{throw {kind:'network',retryMs:600000};}
  if(response.status===429)throw {kind:'rate_limit',retryMs:retryDelay(response.headers.get('retry-after'))};
  if(response.status===404)throw {kind:'not_found',retryMs:1800000};
  if(!response.ok)throw {kind:response.status>=500?'network':'invalid',retryMs:600000};
  const reader=response.body?.getReader();if(!reader)throw {kind:'invalid'};
  const chunks=[];let size=0;
  try{while(true){const {value,done}=await reader.read();if(done)break;size+=value.length;if(size>7*1024*1024){await reader.cancel();throw {kind:'invalid'};}chunks.push(value);}}catch(e){throw e?.kind?e:{kind:'network'};}
  const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}
  let data;try{data=JSON.parse(new TextDecoder().decode(bytes));}catch{throw {kind:'invalid'};}
  if(data?.error)throw {kind:/not found/i.test(String(data.error))?'not_found':'invalid',retryMs:1800000};
  return data;
}
export async function processQueue({token=process.env.SITES_SYNC_TOKEN,fetcher=fetch,sleep=ms=>new Promise(r=>setTimeout(r,ms))}={}){
  if(!token?.trim())throw Error('SITES_SYNC_TOKEN is missing');
  async function service(body){const r=await fetcher(SERVICE,{method:'POST',headers:{'Content-Type':'application/json','OAI-Sites-Authorization':`Bearer ${token.trim()}`},body:JSON.stringify(body),redirect:'manual',signal:AbortSignal.timeout(90000)});if(!r.ok)throw Error(`Queue service HTTP ${r.status}; task remains durable`);return r.json();}
  let heroes,processed=0,changed=false;
  for(let i=0;i<8;i++){
    const {job,skipped}=await service({action:'claim'});if(skipped){processed++;changed=true;continue;}if(!job)break;
    let payload;
    try{const raw=await fetchData('matches/'+job.matchId,fetcher);heroes??=await fetchData('constants/heroes',fetcher);payload={raw,heroes};}
    catch(failure){payload={failure:{kind:failure?.kind||'network',retryMs:failure?.retryMs||600000}};}
    const result=await service({action:'complete',...job,...payload});processed++;changed ||= ['imported','existing'].includes(result.status);
    console.log(`Match ${job.matchId}: ${result.status}`);
    if(payload.failure?.kind==='rate_limit')break;
    await sleep(2000);
  }
  return {processed,changed};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  const result=await processQueue();console.log(JSON.stringify(result));
  if(process.env.GITHUB_OUTPUT)await appendFile(process.env.GITHUB_OUTPUT,`changed=${result.changed}\n`);
}
