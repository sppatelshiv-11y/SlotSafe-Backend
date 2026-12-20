const {Audit}=require('../models');
async function record(actor,action,target,details={},session){
  await Audit.create([{actor,action,target:String(target),details}],session?{session}:{});
}
module.exports={record};
