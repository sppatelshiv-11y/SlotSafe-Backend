require('dotenv').config();
const {randomUUID}=require('crypto');
const {performance}=require('perf_hooks');
const fs=require('fs');
const base=(process.env.API_URL||'http://localhost:5000/api').replace(/\/$/,'');
const password=process.env.DEMO_PASSWORD;
const N=Number(process.env.CONCURRENT_REQUESTS||100);
const samples=Number(process.env.READ_SAMPLES||100);
async function request(path,options={}){
  const start=performance.now();
  try{
    const res=await fetch(base+path,{...options,headers:{'Content-Type':'application/json',...options.headers},signal:AbortSignal.timeout(60000)});
    return {status:res.status,json:await res.json(),ms:performance.now()-start,cache:res.headers.get('x-cache')};
  }catch(err){return {status:0,error:err.message,ms:performance.now()-start};}
}
function metrics(results,wall){
  const times=results.map(r=>r.ms).sort((a,b)=>a-b);
  const percentile=p=>Number(times[Math.max(0,Math.ceil(times.length*p)-1)].toFixed(2));
  const statuses=Object.create(null),cache=Object.create(null);
  for(const r of results){statuses[r.status]=(statuses[r.status]||0)+1;if(r.cache)cache[r.cache]=(cache[r.cache]||0)+1;}
  return {requests:results.length,statuses,cache,p50Ms:percentile(.5),p95Ms:percentile(.95),wallMs:Number(wall.toFixed(2)),requestsPerSecond:Number((results.length*1000/wall).toFixed(2))};
}
async function main(){
  if(!Number.isInteger(N)||N<2||N>1000||!Number.isInteger(samples)||samples<1||samples>10000)throw Error('Invalid benchmark size');
  const readOnly=process.argv.includes('--reads-only');
  const report={date:new Date().toISOString(),base};
  if(!readOnly){
    if(!password)throw Error('DEMO_PASSWORD is required; run seed before benchmark.');
    const login=await request('/auth/login',{method:'POST',body:JSON.stringify({email:'customer@slotsafe.test',password})});
    if(login.status!==200)throw Error('Demo login failed: '+JSON.stringify(login));
    const token=login.json.token;
    const auth={Authorization:'Bearer '+token};
    const list=await request('/slots?limit=100');
    const slot=list.json?.items?.find(s=>s.available);
    if(!slot)throw Error('No open slot; seed new future slots or cancel demo bookings');
    const start=performance.now();
    const results=await Promise.all(Array.from({length:N},()=>request('/bookings',{method:'POST',headers:{...auth,'Idempotency-Key':randomUUID()},body:JSON.stringify({slotId:slot._id})})));
    report.booking=metrics(results,performance.now()-start);
    const winners=results.filter(r=>r.status===201);
    report.booking.successfulCreates=winners.length;
    report.booking.conflicts=results.filter(r=>r.status===409).length;
    report.booking.unexpected=results.filter(r=>![201,409].includes(r.status)).length;
    report.booking.passed=winners.length===1&&report.booking.conflicts===N-1;
    // Keep the demo usable: release only this benchmark's hold.
    if(winners.length===1)await request('/bookings/'+winners[0].json.booking.id+'/cancel',{method:'POST',headers:auth});
    if(!report.booking.passed)process.exitCode=1;
  }
  await request('/services?page=1&limit=20'); // warm-up, excluded
  const start=performance.now(),reads=[];
  for(let i=0;i<samples;i++)reads.push(await request('/services?page=1&limit=20'));
  report.reads=metrics(reads,performance.now()-start);
  if(reads.some(r=>r.status!==200))process.exitCode=1;
  const file='benchmark-results-'+Date.now()+'.json';
  fs.writeFileSync(file,JSON.stringify(report,null,2));
  console.log(JSON.stringify(report,null,2)); console.log('Saved '+file);
}
main().catch(e=>{console.error(e.message);process.exitCode=1;});
