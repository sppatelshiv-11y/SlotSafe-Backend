const {z}=require('zod');
const {User,Worker,Service,Slot,ServiceRequest}=require('../models');
const {tx}=require('../db');
const {validate,objectId,idParam,page}=require('../middleware');
const {fail}=require('../errors');
const {record}=require('../services/audit');
const approved={$or:[{approvalStatus:'APPROVED'},{approvalStatus:{$exists:false}}]};
async function lockProfile(user,session){
  const p=await Worker.findOneAndUpdate({user,...approved},{$inc:{revision:1}},{session,new:true});
  if(!p)fail(403,'WORKER_NOT_APPROVED','Only approved workers may manage services');
  return p;
}
async function checkServices(ids,session){
  if(await Service.countDocuments({_id:{$in:ids},active:true}).session(session)!==ids.length)
    fail(400,'INVALID_SERVICE','Every requested service must be active');
}
const idsSchema=z.object({services:z.array(objectId).min(1).max(30)}).strict();
const decisionSchema=z.object({decision:z.enum(['APPROVED','REJECTED'])}).strict();
const profileSchema=z.object({city:z.string().trim().min(2).max(100),name:z.string().trim().min(2).max(100),experienceYears:z.number().int().min(0).max(60),bio:z.string().trim().max(500)}).partial().strict().refine(v=>Object.keys(v).length>0);
async function listRequests(filter,p,limit,includeUsers=false){
  const [items,total]=await Promise.all([ServiceRequest.find(filter).sort({createdAt:-1,_id:-1}).skip((p-1)*limit).limit(limit).select('-__v').lean(),ServiceRequest.countDocuments(filter)]);
  const services=await Service.find({_id:{$in:items.flatMap(r=>r.services)}}).select('name active').lean();
  const map=new Map(services.map(s=>[String(s._id),s]));
  const users=includeUsers?await User.find({_id:{$in:items.map(r=>r.worker)}}).select('name email').lean():[];
  const byUser=new Map(users.map(u=>[String(u._id),u]));
  return {items:items.map(r=>({...r,serviceNames:r.services.map(id=>map.get(String(id))?.name||'Unavailable service'),...(includeUsers?{workerName:byUser.get(String(r.worker))?.name,workerEmail:byUser.get(String(r.worker))?.email}:{})})),total,page:p,limit};
}
function mountWorkerManagement(api,cfg,cache,{protect,admin,worker}){
  api.patch('/workers/me/profile',protect,worker,validate(profileSchema),async(req,res)=>{
    const {city,name,experienceYears,bio}=req.validated.body;
    await tx(async session=>{
      const p=await lockProfile(req.user._id,session);
      if(city)p.city=city;if(experienceYears!==undefined)p.experienceYears=experienceYears;if(bio!==undefined)p.bio=bio;await p.save({session});
      if(name)await User.updateOne({_id:req.user._id,role:'worker'},{$set:{name}},{session,runValidators:true});
    });
    res.json({updated:true});
  });
  api.get('/workers/me/service-requests',protect,worker,validate(page,'query'),async(req,res)=>{
    const {page:p,limit}=req.validated.query;res.json(await listRequests({worker:req.user._id},p,limit));
  });
  api.post('/workers/me/service-requests',protect,worker,validate(idsSchema),async(req,res)=>{
    const ids=[...new Set(req.validated.body.services.map(v=>v.toLowerCase()))];
    const result=await tx(async session=>{
      const p=await lockProfile(req.user._id,session);
      if(ids.some(id=>p.services.some(s=>String(s)===id)))fail(409,'ALREADY_ASSIGNED','Service is already assigned');
      if(p.services.length+ids.length>30)fail(400,'SERVICE_LIMIT','A worker may offer up to 30 services');
      await checkServices(ids,session);
      if(await ServiceRequest.exists({worker:req.user._id,status:'PENDING'}).session(session))fail(409,'PENDING_REQUEST','Wait for your pending request to be reviewed');
      const [r]=await ServiceRequest.create([{worker:req.user._id,services:ids}],{session});return r;
    });
    res.status(201).json(result);
  });
  api.delete('/workers/me/services/:id',protect,worker,validate(idParam,'params'),async(req,res)=>{
    const id=req.validated.params.id.toLowerCase();
    const count=await tx(async session=>{
      const p=await lockProfile(req.user._id,session);
      if(!p.services.some(s=>String(s)===id))fail(404,'SERVICE_NOT_ASSIGNED','Service is not assigned');
      if(p.services.length<=1)fail(409,'LAST_SERVICE','Keep at least one assigned service');
      p.services=p.services.filter(s=>String(s)!==id);await p.save({session});
      const result=await Slot.updateMany({worker:req.user._id,service:id,startsAt:{$gt:new Date()},closed:{$ne:true}},{$set:{closed:true}},{session});
      return result.modifiedCount;
    });
    res.json({removed:true,closedSlots:count});
  });
  api.get('/admin/service-requests',protect,admin,validate(page.extend({status:z.enum(['PENDING','APPROVED','REJECTED','ALL']).default('PENDING')}),'query'),async(req,res)=>{
    const {page:p,limit,status}=req.validated.query;
    res.json(await listRequests(status==='ALL'?{}:{status},p,limit,true));
  });
  api.patch('/admin/service-requests/:id',protect,admin,validate(idParam,'params'),validate(decisionSchema),async(req,res)=>{
    const {id}=req.validated.params,{decision}=req.validated.body;
    const result=await tx(async session=>{
      const r=await ServiceRequest.findById(id).session(session);
      if(!r)fail(404,'REQUEST_NOT_FOUND','Service request not found');
      if(r.status!=='PENDING')fail(409,'ALREADY_REVIEWED','Request has been reviewed');
      if(decision==='APPROVED'){
        const p=await lockProfile(r.worker,session);
        await checkServices(r.services,session);
        const combined=[...new Set([...p.services,...r.services].map(String))];
        if(combined.length>30)fail(400,'SERVICE_LIMIT','A worker may offer up to 30 services');
        p.services=combined;await p.save({session});
      }
      const reviewed=await ServiceRequest.findOneAndUpdate({_id:id,status:'PENDING'},{$set:{status:decision,reviewedBy:req.user._id,reviewedAt:new Date()}},{session,new:true});
      if(!reviewed)fail(409,'ALREADY_REVIEWED','Request has been reviewed');await record(req.user._id,'service-request.review',id,{decision},session);return reviewed;
    });
    res.json(result);
  });
}
module.exports={mountWorkerManagement};
