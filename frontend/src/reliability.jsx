import React,{useEffect,useState} from 'react';
import {ShieldCheck,RefreshCw,Star,CreditCard,Activity} from 'lucide-react';
const money=n=>new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR'}).format((n||0)/100);
const date=d=>d?new Date(d).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'}):'Not yet recorded';
const btn=(label,action,disabled=false,variant='secondary')=><button type="button" className={'btn '+variant} onClick={action} disabled={disabled}>{label}</button>;
export function VerificationPanel({secure,notify}){
  const [data,setData]=useState(null),[phone,setPhone]=useState(''),[sent,setSent]=useState({}),[codes,setCodes]=useState({}),[busy,setBusy]=useState(false),[consent,setConsent]=useState(false),[error,setError]=useState('');
  async function load(){try{const d=await secure('/verification/status');setData(d);setPhone(v=>v||d.phone||'');setError('')}catch(e){setError(e.message)}}
  useEffect(()=>{load()},[]);
  async function send(channel){setBusy(true);try{await secure('/verification/start',{method:'POST',body:{channel,...(channel==='sms'?{phone}:{}),consent:true}});setSent(v=>({...v,[channel]:true}));notify('Verification code requested. Check your '+(channel==='email'?'email':'phone')+'.')}catch(e){notify(e.message,true)}finally{setBusy(false)}}
  async function check(channel){setBusy(true);try{await secure('/verification/check',{method:'POST',body:{channel,code:codes[channel]||''}});setSent(v=>({...v,[channel]:false}));setCodes(v=>({...v,[channel]:''}));notify('Contact verified.');await load()}catch(e){notify(e.message,true)}finally{setBusy(false)}}
  return <section className="card admin-card reliability-card"><h3><ShieldCheck size={22}/> Contact verification</h3>{error&&<p role="alert">{error}</p>}{!data?<p>Loading verification status…</p>:<>
  <p>Verify contact ownership. This does not verify identity, professional qualifications, or guarantee safety.</p>
  <div className="feature-line"><strong>Email</strong><span>{data.emailVerified?'Verified ✓':'Not verified'}</span></div><small>{data.email}</small>
  <div className="feature-line"><strong>Phone</strong><span>{data.phoneVerified?'Verified ✓':'Not verified'}</span></div>
  <label className="field">Mobile number (international format)<input type="tel" value={phone} disabled={busy} onChange={e=>{setPhone(e.target.value);setSent(v=>({...v,sms:false}))}} placeholder="+919876543210" maxLength={16}/></label>
  <label className="check-label"><input type="checkbox" checked={consent} onChange={e=>setConsent(e.target.checked)}/> Allow the selected contact to be sent to the verification provider (Resend or Twilio).</label>
  {['email','sms'].map(channel=><div className="verification-row" key={channel}><div className="inline-actions">{btn(channel==='email'?'Send email code':'Send SMS code',()=>send(channel),busy||!consent||!data.providers[channel]||(channel==='email'&&data.emailVerified)||(channel==='sms'&&!/^\+[1-9]\d{7,14}$/.test(phone)),'primary')}{!data.providers[channel]&&<small className="muted">Provider not configured</small>}</div>
  {sent[channel]&&<div className="inline-actions"><input aria-label={channel+' verification code'} inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={codes[channel]||''} onChange={e=>setCodes(v=>({...v,[channel]:e.target.value.replace(/\D/g,'')}))}/>{btn('Verify code',()=>check(channel),busy||!/^\d{6}$/.test(codes[channel]||''))}</div>}</div>)}
  <small className="tiny">Codes expire after 10 minutes. Five guesses per code; wait at least one minute between requests. No code is returned by the API.</small>
  </>}</section>
}
export function Operations({secure,notify}){
  const [d,setD]=useState(null),[audit,setAudit]=useState([]),[error,setError]=useState('');
  async function load(){try{const [a,b]=await Promise.all([secure('/admin/operations'),secure('/admin/audit?limit=10')]);setD(a);setAudit(b.items);setError('')}catch(e){setError(e.message)}}
  useEffect(()=>{load()},[]);
  return <section className="card admin-card reliability-card"><div className="section-head"><h3><Activity size={22}/> Operations and audit</h3>{btn('Refresh',load)}</div>
  {error&&<p role="alert">{error}</p>}{d&&<><div className="ops-grid">{[['Expired holds awaiting cleanup',d.overdueHolds],['Pending notification events',d.pendingOutbox],['Test payments to review',d.testPaymentsNeedingReview]].map(([label,value])=><div className="substat" key={label}><small>{label}</small><strong>{value}</strong></div>)}</div><h4>Maintenance status</h4>{['expire','notify'].map(n=>{const t=d.tasks.find(x=>x.name===n);return <div className="feature-line" key={n}><div><strong>{n==='expire'?'Reservation cleanup':'Notification delivery'}</strong><small>{date(t?.lastSuccess)}</small></div><span className={t?.healthy?'risk-low':'risk-high'}>{t?.healthy?'Recent heartbeat':'No recent heartbeat'}</span></div>})}<h4>Integrations</h4><p className="tiny">Email: {d.providers.email?'Configured':'Not configured'} · SMS: {d.providers.sms?'Configured':'Not configured'} · Razorpay test: {d.providers.payment?'Configured':'Not configured'}</p></>}
  <h4>Recent admin actions</h4>{audit.length?audit.map(a=><div className="feature-line" key={a._id}><div><strong>{a.action}</strong><small>{date(a.createdAt)} · {a.details?.decision||a.target.slice(-8)}</small></div><small>Admin …{String(a.actor).slice(-6)}</small></div>):<p className="tiny">New actions will be recorded here. No historical actions are backfilled.</p>}</section>
}
export function WorkerSummary({secure}){
  const [d,setD]=useState(null);
  useEffect(()=>{secure('/workers/me/summary').then(setD).catch(()=>{})},[]);
  if(!d)return null;
  return <section className="card admin-card reliability-card"><h3><Star size={20}/> Service performance</h3><div className="ops-grid"><div className="substat"><small>Completed appointments</small><strong>{d.completed}</strong></div><div className="substat"><small>Completed booking value (demo)</small><strong>{money(d.completedValuePaise)}</strong></div><div className="substat"><small>Customer rating</small><strong>{d.rating?d.rating.toFixed(1)+' / 5':'—'}</strong><small>{d.reviews} reviews</small></div></div></section>
}
export function RatingForm({booking,secure,notify}){
  const [rating,setRating]=useState(5),[comment,setComment]=useState(''),[review,setReview]=useState(null),[loaded,setLoaded]=useState(false),[busy,setBusy]=useState(false);
  useEffect(()=>{secure('/bookings/'+booking.id+'/review').then(r=>{setReview(r);setLoaded(true)}).catch(e=>notify(e.message,true))},[booking.id]);
  async function submit(e){e.preventDefault();setBusy(true);try{setReview(await secure('/bookings/'+booking.id+'/review',{method:'POST',body:{rating,comment}}));notify('Review published.')}catch(e){notify(e.message,true)}finally{setBusy(false)}}
  if(!loaded)return null;
  return <div className="booking-extra">{review?<p><Star size={15}/> Your rating: {review.rating}/5 {review.comment&&'· '+review.comment}</p>:<form className="form" onSubmit={submit}><label>Rate completed service<select value={rating} onChange={e=>setRating(Number(e.target.value))}>{[5,4,3,2,1].map(v=><option key={v} value={v}>{v}/5</option>)}</select></label><label>Public review (optional)<textarea rows="2" maxLength={500} value={comment} onChange={e=>setComment(e.target.value)} placeholder="Do not include personal information"/></label><button className="btn secondary" disabled={busy}>Submit review</button></form>}</div>
}
let checkoutPromise;
function checkout(){
  if(window.Razorpay)return Promise.resolve(window.Razorpay);
  if(!checkoutPromise) checkoutPromise=new Promise((resolve,reject)=>{const s=document.createElement('script');s.src='https://checkout.razorpay.com/v1/checkout.js';s.onload=()=>window.Razorpay?resolve(window.Razorpay):reject(Error('Checkout failed to load'));s.onerror=()=>{s.remove();reject(Error('Checkout blocked or unavailable. Try again.'))};document.head.appendChild(s)}).catch(e=>{checkoutPromise=null;throw e});
  return checkoutPromise;
}
export function PaymentControls({booking,secure,notify}){
  const [record,setRecord]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState('');const path='/bookings/'+booking.id+'/payment';
  async function load(){try{setRecord(await secure(path));setError('')}catch(e){setError(e.message)}}
  useEffect(()=>{load()},[booking.id]);
  async function refresh(){setBusy(true);try{const r=await secure(path+'/refresh',{method:'POST'});setRecord(r);notify(r.status==='PAID'?'Test payment verified.':r.status==='REVIEW'?'Test payment needs admin review.':'No captured test payment found.')}catch(e){notify(e.message,true)}finally{setBusy(false)}}
  async function pay(){if(!window.confirm('Razorpay TEST MODE only. No real money or real card details. Continue?'))return;setBusy(true);
    try{const r=await secure(path+'/order',{method:'POST'});setRecord(r);if(r.status==='PAID')return;const Razorpay=await checkout();const instance=new Razorpay({key:r.key,amount:r.amount,currency:'INR',order_id:r.orderId,name:'SlotSafe TEST',description:'Portfolio demo – no real charge',handler:async response=>{try{setRecord(await secure(path+'/verify',{method:'POST',body:{razorpay_order_id:response.razorpay_order_id,razorpay_payment_id:response.razorpay_payment_id,razorpay_signature:response.razorpay_signature}}));notify('Test payment result verified.')}catch(e){notify(e.message,true)}},modal:{ondismiss:()=>setBusy(false)}});instance.open();}
    catch(e){notify(e.message,true)}finally{setBusy(false)}}
  function receipt(){const lines=['SLOTSAFE DEMO RECEIPT (not a tax invoice)','Booking: '+booking.id,'Service: '+(booking.serviceName||'Service'),'Amount: '+money(record.amount),'Test transaction: '+record.paymentId,'Status: '+record.status,'No actual money collected.'];const blob=new Blob([lines.join('\n')],{type:'text/plain;charset=utf-8'});const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download='SlotSafe-test-receipt-'+booking.id+'.txt';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
  if(!['CONFIRMED','COMPLETED'].includes(booking.status)&&!record)return null;
  return <div className="booking-extra"><h4><CreditCard size={17}/> Test payment (optional)</h4><p className="tiny">No real money. Booking confirmation is independent of checkout.</p>{error&&<p role="alert">{error}</p>}{record&&<p>Status: <strong>{record.status}</strong></p>}<div className="inline-actions">{['CONFIRMED','COMPLETED'].includes(booking.status)&&(!record||record.status==='READY')&&btn('Pay in test mode',pay,busy||booking.pricePaise<100,'primary')}{record?.orderId&&btn('Refresh payment status',refresh,busy)}{record?.status==='PAID'&&btn('Download demo receipt',receipt,busy)}</div></div>
}
