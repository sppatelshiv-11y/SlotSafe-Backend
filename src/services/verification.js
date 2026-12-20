const {Worker}=require('../models');
const disposableDomains=new Set(['mailinator.com','guerrillamail.com','10minutemail.com','tempmail.com']);
// Rule-based triage, not proof of identity, fraud, or phone ownership.
function profileRisk(profile,email,duplicatePhone=false){
  const reasons=[];
  let score=0;
  const domain=String(email||'').toLowerCase().split('@').pop();
  if(disposableDomains.has(domain)){score+=40;reasons.push('Known disposable email domain (limited list)');}
  if(!profile.phone){score+=15;reasons.push('Phone not provided');}
  if(duplicatePhone){score+=35;reasons.push('Phone also appears on another worker application; manually verify');}
  if(!profile.emailVerifiedAt){score+=10;reasons.push('Email ownership not verified');}
  if(!profile.phoneVerifiedAt){score+=15;reasons.push('Phone ownership not verified');}
  return {score:Math.min(100,score),level:score>=60?'HIGH':score>=35?'MEDIUM':'LOW',reasons,manualReviewRequired:true};
}
async function duplicatePhones(profiles){
  const phones=[...new Set(profiles.map(p=>p.phone).filter(Boolean))];
  if(!phones.length)return new Set();
  const duplicates=await Worker.aggregate([{$match:{phone:{$in:phones}}},{$group:{_id:'$phone',count:{$sum:1}}},{$match:{count:{$gt:1}}}]);
  return new Set(duplicates.map(d=>d._id));
}
const verificationAvailable=cfg=>{const c=require('./providers').capabilities(cfg||{});return c.email||c.sms;};
module.exports={profileRisk,duplicatePhones,verificationAvailable};
