const {randomInt,randomUUID,createHmac,timingSafeEqual}=require('crypto');
const {User,Worker,OtpChallenge,OtpThrottle}=require('../models');
const {tx}=require('../db');
const {fail}=require('../errors');
const {capabilities,sendEmail,twilio}=require('./providers');
const digest=(secret,nonce,value)=>createHmac('sha256',secret).update('slotsafe-otp-v1|'+nonce+'|'+value).digest('hex');
const hexEqual=(a,b)=>typeof a==='string'&&typeof b==='string'&&/^[a-f0-9]{64}$/i.test(a)&&/^[a-f0-9]{64}$/i.test(b)&&timingSafeEqual(Buffer.from(a,'hex'),Buffer.from(b,'hex'));
async function reserveThrottle(key,now){
  try{await OtpThrottle.findOneAndUpdate({_id:key,expiresAt:{$lte:now}},{$set:{expiresAt:new Date(now.getTime()+60000)}},{upsert:true,new:true});}
  catch(e){if(e.code===11000)fail(429,'OTP_COOLDOWN','Wait at least 60 seconds before requesting another code');throw e;}
}
async function status(user,cfg){
  const profile=user.role==='worker'?await Worker.findOne({user:user._id}).lean():null;
  return {email:user.email,emailVerified:Boolean(user.emailVerifiedAt||profile?.emailVerifiedAt),phone:user.phone||profile?.phone||null,phoneVerified:Boolean(user.phoneVerifiedAt||profile?.phoneVerifiedAt),providers:capabilities(cfg)};
}
async function start(user,cfg,{channel,phone}){
  if(!capabilities(cfg)[channel])fail(503,'VERIFICATION_DISABLED','This verification channel is not configured');
  if(channel==='email'&&user.emailVerifiedAt)fail(409,'ALREADY_VERIFIED','Email already verified');
  const target=channel==='email'?user.email:phone;
  if(!target)fail(400,'CONTACT_REQUIRED','Enter a phone number in international format');
  const now=new Date(),nonce=randomUUID(),code=String(randomInt(0,1000000)).padStart(6,'0');
  // Persistent per-account and per-destination cooldown, including when Redis fails.
  await reserveThrottle(digest(cfg.jwtSecret,'account',String(user._id)+':'+channel),now);
  await reserveThrottle(digest(cfg.jwtSecret,'target',channel+':'+target),now);
  const filter={user:user._id,channel};
  await OtpChallenge.findOneAndUpdate(filter,{$set:{target,nonce,digest:channel==='email'?digest(cfg.jwtSecret,nonce,code):null,providerSid:null,expiresAt:new Date(now.getTime()+600000),attempts:0,consumed:false,ready:false}},{upsert:true});
  let sid=null;
  if(channel==='email')await sendEmail(cfg,target,'Your SlotSafe verification code','Your verification code is '+code+'. It expires in 10 minutes. Do not share this code.','otp-'+nonce);
  else{
    const result=await twilio(cfg,'Verifications',{To:target,Channel:'sms'});
    if(result.status!=='pending'||!/^VE[0-9a-fA-F]{32}$/.test(result.sid||''))fail(502,'SMS_RESPONSE','SMS verification could not be started');
    sid=result.sid;
  }
  await OtpChallenge.updateOne({...filter,nonce},{$set:{ready:true,providerSid:sid}});
  return {sent:true,expiresIn:600};
}
async function check(user,cfg,{channel,code}){
  if(!capabilities(cfg)[channel])fail(503,'VERIFICATION_DISABLED','This verification channel is not configured');
  const q={user:user._id,channel,ready:true,consumed:false,expiresAt:{$gt:new Date()},attempts:{$lt:5}};
  const challenge=await OtpChallenge.findOneAndUpdate(q,{$inc:{attempts:1}},{new:true}).select('+target +digest +providerSid');
  if(!challenge)fail(400,'OTP_UNAVAILABLE','Code expired or attempts exhausted. Request a new code.');
  let valid=false;
  if(channel==='email')valid=challenge.target===user.email&&hexEqual(challenge.digest,digest(cfg.jwtSecret,challenge.nonce,code));
  else{
    const result=await twilio(cfg,'VerificationCheck',{VerificationSid:challenge.providerSid,Code:code});
    valid=result.status==='approved'&&result.to===challenge.target&&result.sid===challenge.providerSid;
  }
  if(!valid)fail(400,'INVALID_OTP','Code incorrect');
  await tx(async session=>{
    const claim=await OtpChallenge.updateOne({_id:challenge._id,nonce:challenge.nonce,consumed:false,expiresAt:{$gt:new Date()}},{$set:{consumed:true}},{session});
    if(claim.modifiedCount!==1)fail(409,'OTP_USED','Code already used or expired');
    const update=channel==='email'?{emailVerifiedAt:new Date()}:{phone:challenge.target,phoneVerifiedAt:new Date()};
    const matched=await User.updateOne({_id:user._id,active:true,...(channel==='email'?{email:challenge.target}:{})},{$set:update},{session});
    if(matched.matchedCount!==1)fail(409,'CONTACT_CHANGED','Account details changed');
    if(user.role==='worker')await Worker.updateOne({user:user._id},{$set:update},{session});
  });
  return {verified:true,channel};
}
module.exports={digest,hexEqual,start,check,status};
