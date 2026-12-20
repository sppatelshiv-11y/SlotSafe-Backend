import React,{useState,useEffect,useRef} from 'react';
import {Sparkles,Plus,RefreshCw,ShieldCheck,CalendarDays,Send} from 'lucide-react';
const btn=(label,onClick,disabled=false,variant='secondary')=><button type="button" className={'btn '+variant} onClick={onClick} disabled={disabled}>{label}</button>;
const money=n=>new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR'}).format(n/100);
const when=d=>new Intl.DateTimeFormat('en-IN',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Kolkata'}).format(new Date(d));
export function RiskDetails({risk,phoneMasked}){
  if(!risk)return null;
  return <div className="risk-box"><strong className={'risk-'+risk.level.toLowerCase()}>Review priority: {risk.level} · {risk.score}/100</strong>{phoneMasked&&<small>Phone ending {phoneMasked}</small>}<ul>{risk.reasons.map(r=><li key={r}>{r}</li>)}</ul><small>Rule-based screening only. Not proof of fraud or identity. Manual review required.</small></div>;
}
export function WorkerServices({profile,user,services,secure,notify,onUpdated}){
  const [chosen,setChosen]=useState([]),[requests,setRequests]=useState([]),[busy,setBusy]=useState(false),[error,setError]=useState('');
  const [page,setPage]=useState(1),[total,setTotal]=useState(0);
  const available=services.filter(s=>!profile.services.includes(s._id));
  async function load(){try{const r=await secure('/workers/me/service-requests?page='+page+'&limit=10');setRequests(r.items);setTotal(r.total);setError('')}catch(e){setError(e.message)}}
  useEffect(()=>{load()},[page]);
  async function action(fn,msg){setBusy(true);try{await fn();notify(msg);setChosen([]);await load();await onUpdated()}catch(e){notify(e.message,true)}finally{setBusy(false)}}
  return <div className="dash-grid extra-grid">
    <div className="card admin-card"><h3><Plus size={22}/> Manage offered services</h3><p>Request extra catalog services or stop offering existing ones. Your confirmed and held bookings stay intact.</p>
      <div className="slot-table">{profile.services.map(id=><div key={id}><strong>{services.find(s=>s._id===id)?.name||'Inactive service'}</strong>{btn('Remove',()=>{if(window.confirm('Close future slots for this service? Existing bookings remain.'))action(()=>secure('/workers/me/services/'+id,{method:'DELETE'}),'Service removed. Future slots closed.')},busy||profile.services.length<=1,'danger')}</div>)}</div>
      <form className="form" onSubmit={e=>{e.preventDefault();action(()=>secure('/workers/me/service-requests',{method:'POST',body:{services:chosen}}),'Service request submitted.')}}>
        <fieldset><legend>Request additional services</legend>{available.length?available.map(s=><label className="check-label" key={s._id}><input type="checkbox" checked={chosen.includes(s._id)} onChange={e=>setChosen(v=>e.target.checked?[...v,s._id]:v.filter(id=>id!==s._id))}/>{s.name}</label>):<p className="tiny">No additional catalog services. An admin can add new categories.</p>}</fieldset>
        <button className="btn primary" disabled={busy||!chosen.length||requests.some(r=>r.status==='PENDING')}>Submit request</button>
      </form>
      <h4>Request history</h4>{error&&<p role="alert">{error}</p>}{requests.length?requests.map(r=><div className="feature-line" key={r._id}><span>{r.serviceNames.join(', ')}</span><strong>{r.status}</strong></div>):<p className="tiny">No service requests yet.</p>}
      <div className="inline-actions">{btn('Previous',()=>setPage(v=>v-1),page===1)}{btn('Next',()=>setPage(v=>v+1),page*10>=total)}{btn('Refresh',load,busy)}</div>
    </div>
    <div className="card admin-card"><h3>Edit profile</h3><form className="form" onSubmit={e=>{e.preventDefault();const f=new FormData(e.currentTarget);action(()=>secure('/workers/me/profile',{method:'PATCH',body:{name:f.get('name'),city:f.get('city'),experienceYears:Number(f.get('experienceYears')),bio:f.get('bio')}}),'Profile saved. Sign in again to refresh your display name.')}}><label>Display name<input name="name" minLength={2} maxLength={100} required defaultValue={user.name}/></label><label>City<input name="city" minLength={2} maxLength={100} required defaultValue={profile.city}/></label><label>Years of experience<input name="experienceYears" type="number" min="0" max="60" defaultValue={profile.experienceYears||0} required/></label><label>Professional bio<textarea name="bio" rows="3" maxLength={500} defaultValue={profile.bio||""}/></label><button className="btn primary" disabled={busy}>Save profile</button></form><p className="tiny">Use the contact verification panel to verify email or phone.</p></div>
  </div>;
}
export function AdminServiceRequests({secure,notify}){
  const [status,setStatus]=useState('PENDING'),[page,setPage]=useState(1),[data,setData]=useState({items:[],total:0}),[busy,setBusy]=useState(false),[error,setError]=useState(''),[refresh,setRefresh]=useState(0);
  useEffect(()=>{let live=true;setError('');secure('/admin/service-requests?status='+status+'&page='+page+'&limit=10').then(d=>{if(live)setData(d)}).catch(e=>{if(live)setError(e.message)});return()=>{live=false}},[page,status,refresh]);
  async function review(r,decision){setBusy(true);try{await secure('/admin/service-requests/'+r._id,{method:'PATCH',body:{decision}});notify('Service request '+decision.toLowerCase());setRefresh(v=>v+1)}catch(e){notify(e.message,true)}finally{setBusy(false)}}
  return <section className="card admin-card review-queue"><div className="section-head"><h3><ShieldCheck size={21}/> Additional service requests</h3>{btn('Refresh',()=>setRefresh(v=>v+1),busy)}</div><div className="filter-row">{['PENDING','APPROVED','REJECTED','ALL'].map(s=><button className={'filter '+(status===s?'selected':'')} onClick={()=>{setStatus(s);setPage(1)}} key={s}>{s}</button>)}</div>{error&&<p role="alert">{error}</p>}{!data.items.length?<p>No requests on this page.</p>:data.items.map(r=><article key={r._id} className="review-item"><div><strong>{r.workerName||'Worker'}</strong><small>{r.workerEmail}</small><small>{r.serviceNames.join(', ')}</small><small>{r.status}</small></div>{r.status==='PENDING'&&<div className="review-actions">{btn('Approve',()=>review(r,'APPROVED'),busy,'primary')}{btn('Reject',()=>review(r,'REJECTED'),busy,'danger')}</div>}</article>)}<div className="pagination"><span>{data.total} requests · Page {page}</span><div className="inline-actions">{btn('Previous',()=>setPage(v=>v-1),page===1)}{btn('Next',()=>setPage(v=>v+1),page*10>=data.total)}</div></div></section>;
}
export function Assistant({secure,notify,onBooked}){
  const [status,setStatus]=useState(null),[consent,setConsent]=useState(false),[input,setInput]=useState(''),[messages,setMessages]=useState([]),[busy,setBusy]=useState(false),[reserving,setReserving]=useState(false),[error,setError]=useState('');
  const keys=useRef(new Map());
  useEffect(()=>{secure('/ai/status').then(setStatus).catch(e=>setError(e.message))},[]);
  async function send(prompt){
    const message=prompt.trim();if(message.length<2||busy)return;
    const history=messages.slice(-6).map(m=>({role:m.role,content:m.content.slice(0,1000)}));
    setInput('');setBusy(true);setError('');setMessages(v=>[...v,{role:'user',content:message}]);
    try{const r=await secure('/ai/chat',{method:'POST',body:{message,history,consent}});setMessages(v=>[...v,{role:'assistant',content:r.answer,...r}])}catch(e){setError(e.message)}finally{setBusy(false)}
  }
  async function reserve(s){
    if(!window.confirm('Hold '+s.serviceName+' at '+when(s.startsAt)+' IST for '+money(s.pricePaise)+'? Confirm it from My bookings.'))return;
    if(!keys.current.has(s.slotId))keys.current.set(s.slotId,typeof crypto.randomUUID==='function'?crypto.randomUUID():Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join(''));
    setReserving(true);try{await secure('/bookings',{method:'POST',body:{slotId:s.slotId},key:keys.current.get(s.slotId)});notify('Slot held. Confirm your booking before the hold expires.');onBooked()}catch(e){notify(e.message,true)}finally{setReserving(false)}
  }
  return <section className="dashboard section assistant-page"><div className="section-head"><div><h2><Sparkles size={29}/> Booking assistant</h2><p>Ask about services, availability or booking policies.</p></div><span className="status status-available">{status?.configured?(status.provider+' configured'):'Local search mode'}</span></div>
    <div className="card admin-card assistant-panel">
      {status?.configured?<label className="check-label"><input type="checkbox" checked={consent} onChange={e=>setConsent(e.target.checked)}/> Allow {status.provider} to process my messages and relevant catalog information. Do not enter sensitive or personal information. {status.provider==='Gemini'?'Free-tier prompts and responses may be reviewed and used to improve Google AI.':''}</label>:<p className="tiny">AI provider key not configured. Answers use local keyword search, not an LLM.</p>}
      {!messages.length&&<div className="assistant-intro"><Sparkles size={34}/><h3>How can I help?</h3><div className="assistant-prompts">{['Find AC repair slots tomorrow','How does booking cancellation work?','Can I reschedule an appointment?'].map(q=>btn(q,()=>send(q),busy))}</div></div>}
      <div className="chat-list" aria-live="polite">{messages.map((m,i)=><article key={i} className={'chat-message '+m.role}><strong>{m.role==='user'?'You':m.mode==='ai'?'SlotSafe AI':'Local policy search'}</strong>{m.mode&&<small className="tiny">{m.retrieval==='semantic'?'Semantic RAG':'Keyword retrieval'}</small>}{m.notice&&<p className="tiny">{m.notice}</p>}<p className="chat-text">{m.content}</p>{m.sources?.length>0&&<details><summary>Retrieved policy sources ({m.sources.length})</summary>{m.sources.map(s=><p key={s.id}><strong>{s.title}</strong><br/>{s.text}</p>)}</details>}{m.cards?.length>0&&<div className="assistant-slots">{m.cards.map(s=><div className="assistant-slot" key={s.slotId}><div><strong>{s.serviceName}</strong><small><CalendarDays size={15}/> {when(s.startsAt)} IST · {s.city}</small><strong>{money(s.pricePaise)}</strong></div>{btn('Hold this slot',()=>reserve(s),reserving||Date.parse(s.startsAt)<=Date.now(),'primary')}</div>)}</div>}</article>)}{busy&&<p>Finding information…</p>}</div>
      {error&&<div className="notice error" role="alert">{error}</div>}
      <form className="assistant-form" onSubmit={e=>{e.preventDefault();send(input)}}><input aria-label="Your question" maxLength={600} value={input} onChange={e=>setInput(e.target.value)} placeholder="Ask about an available service…" disabled={busy}/><button className="btn primary" disabled={busy||input.trim().length<2} type="submit"><Send size={18}/> Send</button></form>
      <small className="tiny">AI can make mistakes. Live availability is rechecked by the booking API, and only you can confirm an appointment.</small>
    </div>
  </section>;
}
