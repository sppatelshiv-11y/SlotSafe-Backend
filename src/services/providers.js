const {fail}=require('../errors');
const i=cfg=>cfg.integrations||{};
const capabilities=cfg=>{const c=i(cfg);return {
  email:Boolean(c.resendKey&&c.emailFrom),
  sms:Boolean(c.twilioKey&&c.twilioSecret&&/^VA[0-9a-fA-F]{32}$/.test(c.twilioService||'')),
  payment:Boolean(/^rzp_test_[A-Za-z0-9]+$/.test(c.razorpayKey||'')&&c.razorpaySecret),
  requireWorkerVerification:Boolean(c.requireWorkerVerification)
};};
async function providerRequest(url,options,fetcher=fetch){
  let response;
  try {response=await fetcher(url,{...options,signal:AbortSignal.timeout(12000)});}catch{fail(503,'PROVIDER_UNAVAILABLE','External provider unavailable. Try again later.');}
  if(!response.ok)fail(502,'PROVIDER_REJECTED','External provider rejected the request.');
  try{return await response.json();}catch{fail(502,'PROVIDER_RESPONSE','Invalid external provider response');}
}
const basic=(key,secret)=>'Basic '+Buffer.from(key+':'+secret).toString('base64');
async function sendEmail(cfg,to,subject,text,idempotencyKey,fetcher=fetch){
  if(!capabilities(cfg).email)fail(503,'EMAIL_DISABLED','Email provider not configured');
  const c=i(cfg);
  return providerRequest('https://api.resend.com/emails',{method:'POST',headers:{Authorization:'Bearer '+c.resendKey,'Content-Type':'application/json','Idempotency-Key':idempotencyKey},body:JSON.stringify({from:c.emailFrom,to:[to],subject,text})},fetcher);
}
async function twilio(cfg,resource,form,fetcher=fetch){
  if(!capabilities(cfg).sms)fail(503,'SMS_DISABLED','SMS provider not configured');
  const c=i(cfg);
  return providerRequest('https://verify.twilio.com/v2/Services/'+c.twilioService+'/'+resource,{method:'POST',headers:{Authorization:basic(c.twilioKey,c.twilioSecret),'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams(form)},fetcher);
}
async function razorpay(cfg,path,method='GET',body,fetcher=fetch){
  if(!capabilities(cfg).payment)fail(503,'PAYMENT_DISABLED','Razorpay test mode not configured; live keys are refused');
  const c=i(cfg);
  return providerRequest('https://api.razorpay.com/v1/'+path,{method,headers:{Authorization:basic(c.razorpayKey,c.razorpaySecret),'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})},fetcher);
}
module.exports={capabilities,sendEmail,twilio,razorpay};
