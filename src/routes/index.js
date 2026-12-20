const express = require('express');
const { z } = require('zod');
const { rateLimit } = require('express-rate-limit');
const { User, Service, Worker, Slot, Booking, Review } = require('../models');
const { tx } = require('../db');
const { validate, objectId, page, idParam, authenticate, roles } = require('../middleware');
const { fail } = require('../errors');
const auth = require('../services/auth');
const bookings = require('../services/bookings');
const {profileRisk,duplicatePhones,verificationAvailable} = require('../services/verification');
const {mountWorkerManagement} = require('./worker-management');
const {mountAssistant} = require('./assistant');
const {mountReliability} = require('./reliability');
const {record}=require('../services/audit');

const email = z.string().email().max(254).transform(v=>v.toLowerCase());
const password = z.string().min(8).max(72);
const credentials = z.object({email,password}).strict();
const registration = credentials.extend({name:z.string().trim().min(2).max(100)}).strict();
const serviceInput = z.object({name:z.string().trim().min(2).max(100),description:z.string().trim().min(3).max(2000),pricePaise:z.number().int().min(0).max(100000000)});
const workerInput = registration.extend({city:z.string().trim().min(2).max(100),services:z.array(objectId).min(1).max(30),phone:z.string().regex(/^\+[1-9]\d{7,14}$/,'Use international phone format, e.g. +91…').optional()}).strict();
const isoDate=z.string().datetime({offset:true}).transform(v=>new Date(v));
const slotInput=z.object({service:objectId,startsAt:isoDate}).strict();
const keySchema=z.string().regex(/^[A-Za-z0-9._:-]{8,128}$/,'Idempotency-Key must be 8–128 safe characters');
const pagination = async (model,filter,{page,limit},select,sort={createdAt:-1,_id:-1}) => {
  const [items,total]=await Promise.all([
    model.find(filter).select(select).sort(sort).skip((page-1)*limit).limit(limit).lean(),
    model.countDocuments(filter)
  ]);
  return {items,page,limit,total};
};
// Enrich only records already filtered by role and ownership. Batch lookups
// avoid one database query per booking and never expose email/password data.
async function bookingDetails(items) {
  const views=items.map(bookings.publicBooking);
  if (!views.length) return views;
  const [slots,services,users]=await Promise.all([
    Slot.find({_id:{$in:views.map(b=>b.slot)}}).select('startsAt endsAt').lean(),
    Service.find({_id:{$in:views.map(b=>b.service)}}).select('name').lean(),
    User.find({_id:{$in:views.flatMap(b=>[b.customer,b.worker])}}).select('name').lean()
  ]);
  const index=docs=>new Map(docs.map(d=>[String(d._id),d]));
  const slotIndex=index(slots), serviceIndex=index(services),userIndex=index(users);
  return views.map(b=>({...b,startsAt:slotIndex.get(b.slot)?.startsAt||null,
    endsAt:slotIndex.get(b.slot)?.endsAt||null,serviceName:serviceIndex.get(b.service)?.name||null,
    workerName:userIndex.get(b.worker)?.name||null,customerName:userIndex.get(b.customer)?.name||null}));
}
// Missing status is a legacy profile created through trusted admin provisioning.
const approvedFilter = { $or:[{approvalStatus:'APPROVED'},{approvalStatus:{$exists:false}}] };
const profileView = p => ({ _id:p._id,user:p.user,city:p.city,services:p.services,
  approvalStatus:p.approvalStatus||'APPROVED',createdAt:p.createdAt,reviewedAt:p.reviewedAt||null,experienceYears:p.experienceYears||0,bio:p.bio||'' });
async function createWorkerAccount(input,status) {
  const {city,services,phone,...userDetails}=input;
  const unique=[...new Set(services)];
  return tx(async session=>{
    const count=await Service.countDocuments({_id:{$in:unique},active:true}).session(session);
    if(count!==unique.length) fail(400,'INVALID_SERVICE','All worker services must exist and be active');
    const user=await auth.register(userDetails,'worker',session);
    const [profile]=await Worker.create([{user:user._id,city,services:unique,approvalStatus:status,phone:phone||null}],{session});
    return {user:auth.publicUser(user),profile:profileView(profile)};
  });
}
function routes(cfg,cache) {
  const api = express.Router();
  const protect = authenticate(cfg);
  const admin = roles('admin'), worker = roles('worker'), customer = roles('customer');
  const limiter=rateLimit({windowMs:15*60*1000,limit:cfg.authLimit,standardHeaders:'draft-7',legacyHeaders:false,
    handler:(req,res)=>res.status(429).json({error:{code:'RATE_LIMIT',message:'Too many authentication attempts',requestId:req.id}})});
  api.post('/auth/register',limiter,validate(registration),async(req,res)=>{
    const user=await auth.register(req.validated.body);
    res.status(201).json(auth.publicUser(user));
  });
  api.post('/auth/register-worker',limiter,validate(workerInput),async(req,res)=>{
    // Never accept a role, approval status, or reviewedBy from a public request.
    res.status(201).json(await createWorkerAccount(req.validated.body,'PENDING'));
  });
  api.post('/auth/login',limiter,validate(credentials),async(req,res)=>res.json(await auth.login(req.validated.body,cfg)));
  api.get('/auth/me',protect,(req,res)=>res.json(auth.publicUser(req.user)));

  api.get('/services',validate(page,'query'),async(req,res)=>{
    const {page:p,limit}=req.validated.query;
    const result=await cache.listServices(p,limit,()=>pagination(Service,{active:true},{page:p,limit},'-__v',{name:1,_id:1}));
    res.set('X-Cache',result.cache).json(result.data);
  });
  api.get('/services/:id',validate(idParam,'params'),async(req,res)=>{
    const s=await Service.findOne({_id:req.validated.params.id,active:true}).select('-__v').lean();
    if(!s) fail(404,'SERVICE_NOT_FOUND','Service not found');
    res.json(s);
  });
  api.post('/services',protect,admin,validate(serviceInput.strict()),async(req,res)=>{
    const service=await tx(async session=>{const [created]=await Service.create([req.validated.body],{session});await record(req.user._id,'service.create',created._id,{},session);return created;});
    await cache.invalidateServices(); res.status(201).json(service);
  });
  api.patch('/services/:id',protect,admin,validate(idParam,'params'),validate(serviceInput.extend({active:z.boolean()}).partial().strict().refine(v=>Object.keys(v).length>0,'At least one field required')),async(req,res)=>{
    const service=await tx(async session=>{const result=await Service.findByIdAndUpdate(req.validated.params.id,{$set:req.validated.body},{new:true,runValidators:true,session});if(!result)fail(404,'SERVICE_NOT_FOUND','Service not found');await record(req.user._id,'service.update',result._id,{fields:Object.keys(req.validated.body)},session);return result;});
    await cache.invalidateServices(); res.json(service);
  });
  api.get('/workers',validate(page.extend({service:objectId.optional(),city:z.string().trim().max(100).optional()}),'query'),async(req,res)=>{
    const q=req.validated.query;
    const filter={...approvedFilter};
    if(q.service) filter.services=q.service;
    if(q.city) filter.city=q.city;
    // Only approved providers are listed publicly; never include email or review metadata.
    const result=await pagination(Worker,filter,q,'-__v');
    const users=await User.find({_id:{$in:result.items.map(w=>w.user)},active:true}).select('name').lean();
    const names=new Map(users.map(u=>[String(u._id),u.name]));
    const ratings=await Review.aggregate([{$match:{worker:{$in:result.items.map(w=>w.user)}}},{$group:{_id:'$worker',rating:{$avg:'$rating'},reviews:{$sum:1}}}]);
    const byRating=new Map(ratings.map(r=>[String(r._id),r]));
    result.items=result.items.filter(w=>names.has(String(w.user))).map(w=>({_id:w._id,user:w.user,city:w.city,services:w.services,name:names.get(String(w.user)),experienceYears:w.experienceYears||0,bio:w.bio||'',rating:byRating.get(String(w.user))?.rating||null,reviews:byRating.get(String(w.user))?.reviews||0}));
    res.json(result);
  });
  api.get('/workers/me',protect,worker,async(req,res)=>{
    const profile=await Worker.findOne({user:req.user._id}).lean();
    if(!profile) fail(404,'WORKER_PROFILE_NOT_FOUND','Worker profile not found');
    res.json({...profileView(profile),phone:profile.phone||null,emailVerified:Boolean(profile.emailVerifiedAt),phoneVerified:Boolean(profile.phoneVerifiedAt),verificationAvailable:verificationAvailable(cfg),risk:profileRisk(profile,req.user.email,(await duplicatePhones([profile])).has(profile.phone))});
  });
  // Kept for backwards compatibility with existing trusted admin integrations.
  api.post('/workers',protect,admin,validate(workerInput),async(req,res)=>{
    res.status(201).json(await createWorkerAccount(req.validated.body,'APPROVED'));
  });
  api.get('/admin/worker-applications',protect,admin,validate(page.extend({
    status:z.enum(['PENDING','APPROVED','REJECTED','ALL']).default('PENDING')
  }),'query'),async(req,res)=>{
    const q=req.validated.query;
    const filter=q.status==='ALL'?{}:q.status==='APPROVED'?approvedFilter:{approvalStatus:q.status};
    const result=await pagination(Worker,filter,q,'-__v');
    const users=await User.find({_id:{$in:result.items.map(p=>p.user)},role:'worker'}).select('name email').lean();
    const byId=new Map(users.map(u=>[String(u._id),u]));
    const duplicates=await duplicatePhones(result.items);
    result.items=result.items.map(p=>({...profileView(p),name:byId.get(String(p.user))?.name||'Unknown worker',
      email:byId.get(String(p.user))?.email||null,approvalMethod:p.approvalMethod||'MANUAL',risk:profileRisk(p,byId.get(String(p.user))?.email,duplicates.has(p.phone)),phoneMasked:p.phone?'…'+p.phone.slice(-4):null}));
    res.json(result);
  });
  api.patch('/admin/worker-applications/:id',protect,admin,validate(idParam,'params'),validate(
    z.object({decision:z.enum(['APPROVED','REJECTED'])}).strict()),async(req,res)=>{
    const id=req.validated.params.id,decision=req.validated.body.decision;
    const profile=await tx(async session=>{
      const current=await Worker.findById(id).session(session);
      if(!current) fail(404,'WORKER_PROFILE_NOT_FOUND','Worker profile not found');
      if(current.approvalStatus!=='PENDING') fail(409,'ALREADY_REVIEWED','This application has already been reviewed');
      if(decision==='APPROVED'){
        if(cfg.integrations?.requireWorkerVerification&&(!current.emailVerifiedAt||!current.phoneVerifiedAt))fail(409,'VERIFICATION_REQUIRED','Worker must verify email and phone before approval');
        const count=await Service.countDocuments({_id:{$in:current.services},active:true}).session(session);
        if(count!==current.services.length) fail(409,'INVALID_SERVICE','An assigned service is no longer active; reactivate it or reject the application');
      }
      // Conditional write guarantees two simultaneous admin reviews cannot both succeed.
      const result=await Worker.findOneAndUpdate({_id:id,approvalStatus:'PENDING'},{$set:{
        approvalStatus:decision,reviewedAt:new Date(),reviewedBy:req.user._id
      }},{session,new:true,runValidators:true});
      if(!result) fail(409,'ALREADY_REVIEWED','This application has already been reviewed');
      await record(req.user._id,'worker.review',id,{decision},session);
      return profileView(result);
    });
    res.json(profile);
  });
  api.post('/slots',protect,worker,validate(slotInput),async(req,res)=>{
    const {startsAt,service}=req.validated.body;
    if(startsAt<=new Date() || startsAt.getTime()%3600000!==0)
      fail(400,'INVALID_SLOT','Slots must start on a future UTC hour boundary');
    const slot=await tx(async session=>{
      // Serialize slot publication against removing an offered service.
      const profile=await Worker.findOneAndUpdate({user:req.user._id,...approvedFilter},{$inc:{revision:1}},{session,new:true});
      if(!profile)fail(403,'WORKER_NOT_APPROVED','Only approved workers may publish slots');
      const svc=await Service.findOne({_id:service,active:true}).session(session);
      if(!svc||!profile.services.some(id=>String(id)===service))fail(400,'INVALID_SERVICE','Worker is not assigned to this active service');
      // A previously closed, unused slot can be reopened only at the same worker/hour,
      // and only while no historical hold/booking owns it.
      const old=await Slot.findOne({worker:req.user._id,startsAt}).session(session);
      if(old&&old.closed&&old.service.toString()===service&&!old.activeBooking){
        old.closed=false;await old.save({session});return old;
      }
      const [created]=await Slot.create([{worker:req.user._id,service,startsAt,endsAt:new Date(startsAt.getTime()+3600000)}],{session});
      return created;
    });
    res.status(201).json(slot);
  });
  api.get('/slots',validate(page.extend({worker:objectId.optional(),service:objectId.optional(),from:isoDate.optional(),to:isoDate.optional()}),'query'),async(req,res)=>{
    const q=req.validated.query;
    const now=new Date();
    const from=q.from && q.from>now?q.from:now;
    if(q.to && q.to<=from) fail(400,'INVALID_RANGE','to must be later than from');
    const filter={closed:{$ne:true},startsAt:{$gt:from,...(q.to?{$lt:q.to}:{})}};
    if(q.worker) filter.worker=q.worker;
    if(q.service) filter.service=q.service;
    const activeServices=await Service.find({active:true}).distinct('_id');
    if(q.service && !activeServices.some(id=>String(id)===q.service)) return res.json({items:[],page:q.page,limit:q.limit,total:0});
    if(!q.service) filter.service={$in:activeServices};
    const result=await pagination(Slot,filter,q,'-__v',{startsAt:1,_id:1});
    const activeIds=result.items.map(s=>s.activeBooking).filter(Boolean);
    const active=await Booking.find({_id:{$in:activeIds}}).select('status expiresAt').lean();
    const byId=new Map(active.map(b=>[String(b._id),b]));
    result.items=result.items.map(({activeBooking,...s})=>{
      const b=byId.get(String(activeBooking));
      return {...s,available:!activeBooking || Boolean(b && b.status==='HELD' && b.expiresAt<=now)};
    });
    res.json(result);
  });
  api.post('/bookings',protect,customer,validate(z.object({slotId:objectId}).strict()),async(req,res)=>{
    const key=keySchema.safeParse(req.get('Idempotency-Key'));
    if(!key.success) fail(400,'INVALID_IDEMPOTENCY_KEY',key.error.issues[0].message);
    const result=await bookings.create(req.user._id,req.validated.body.slotId,key.data,cfg);
    res.status(result.replayed?200:201).json(result);
  });
  api.get('/bookings',protect,validate(page.extend({status:z.enum(['HELD','CONFIRMED','CANCELLED','EXPIRED','COMPLETED']).optional()}),'query'),async(req,res)=>{
    const q=req.validated.query;
    const filter=req.user.role==='customer'?{customer:req.user._id}:req.user.role==='worker'?{worker:req.user._id}:{};
    if(q.status) filter.status=q.status;
    const result=await pagination(Booking,filter,q,'-__v -idempotencyKey');
    result.items=await bookingDetails(result.items);
    res.json(result);
  });
  api.get('/bookings/:id',protect,validate(idParam,'params'),async(req,res)=>{
    const b=await Booking.findById(req.validated.params.id);
    if(!b) fail(404,'BOOKING_NOT_FOUND','Booking not found');
    if(!bookings.canRead(b,req.user)) fail(403,'FORBIDDEN','Booking belongs to another account');
    res.json((await bookingDetails([b]))[0]);
  });
  for(const action of ['confirm','cancel','complete']){
    api.post('/bookings/:id/'+action,protect,validate(idParam,'params'),async(req,res)=>res.json(await bookings.transition(req.validated.params.id,req.user,action)));
  }
  api.post('/bookings/:id/reschedule',protect,customer,validate(idParam,'params'),validate(z.object({slotId:objectId}).strict()),async(req,res)=>{
    res.json(await bookings.reschedule(req.validated.params.id,req.validated.body.slotId,req.user));
  });
  api.get('/admin/services',protect,admin,validate(page,'query'),async(req,res)=>{
    res.json(await pagination(Service,{},req.validated.query,'-__v',{name:1,_id:1}));
  });
  api.get('/admin/stats',protect,admin,async(req,res)=>{
    const [users,services,counts]=await Promise.all([User.countDocuments(),Service.countDocuments(),Booking.aggregate([{$group:{_id:'$status',count:{$sum:1}}}])]);
    res.json({users,services,bookings:Object.fromEntries(counts.map(c=>[c._id,c.count]))});
  });
  mountWorkerManagement(api,cfg,cache,{protect,admin,worker});
  mountAssistant(api,cfg,cache,{protect,customer});
  mountReliability(api,cfg,{protect,admin,worker,customer});
  return api;
}
module.exports={routes};
