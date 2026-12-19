const {randomUUID}=require('crypto');
const {Outbox}=require('../models');
async function dispatchBatch(send, limit=100){
  let sent=0;
  for(let i=0;i<limit;i++){
    const now=new Date(),token=randomUUID();
    const event=await Outbox.findOneAndUpdate({sentAt:null,nextAttemptAt:{$lte:now},$or:[{lockUntil:null},{lockUntil:{$lte:now}}]},
      {$set:{lockUntil:new Date(now.getTime()+60000),lockToken:token},$inc:{attempts:1}},
      {sort:{createdAt:1},new:true});
    if(!event)break;
    try{
      // Real providers must deduplicate using eventId. Demo sends to structured log only.
      await send({eventId:String(event._id),event:event.event,...event.payload});
      await Outbox.updateOne({_id:event._id,lockToken:token},{$set:{sentAt:new Date(),lockUntil:null,lockToken:null}});
      sent++;
    }catch{
      const seconds=Math.min(3600,Math.pow(2,Math.min(event.attempts,12)));
      await Outbox.updateOne({_id:event._id,lockToken:token},{$set:{lockUntil:null,lockToken:null,nextAttemptAt:new Date(Date.now()+seconds*1000)}});
      // No secret or personal data in error logs.
    }
  }
  return sent;
}
module.exports={dispatchBatch};
