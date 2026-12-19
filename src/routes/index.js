const express = require('express');
const { z } = require('zod');
const { rateLimit } = require('express-rate-limit');
const { User, Service, Worker, Slot, Booking } = require('../models');
const { tx } = require('../db');
const { validate, objectId, page, idParam, authenticate, roles } = require('../middleware');
const { fail } = require('../errors');
const auth = require('../services/auth');
const bookings = require('../services/bookings');

const email = z.string().email().max(254).transform(v=>v.toLowerCase());
const password = z.string().min(8).max(72);
const credentials = z.object({email,password}).strict();
const registration = credentials.extend({name:z.string().trim().min(2).max(100)}).strict();
const serviceInput = z.object({name:z.string().trim().min(2).max(100),description:z.string().trim().min(3).max(2000),pricePaise:z.number().int().min(0).max(100000000)});
const workerInput = registration.extend({city:z.string().trim().min(2).max(100),services:z.array(objectId).min(1).max(30)}).strict();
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
    const service=await Service.create(req.validated.body);
    await cache.invalidateServices(); res.status(201).json(service);
  });
  api.patch('/services/:id',protect,admin,validate(idParam,'params'),validate(serviceInput.extend({active:z.boolean()}).partial().strict().refine(v=>Object.keys(v).length>0,'At least one field required')),async(req,res)=>{
    const service=await Service.findByIdAndUpdate(req.validated.params.id,{$set:req.validated.body},{new:true,runValidators:true});
    if(!service) fail(404,'SERVICE_NOT_FOUND','Service not found');
    await cache.invalidateServices(); res.json(service);
  });
  api.get('/workers',validate(page.extend({service:objectId.optional(),city:z.string().trim().max(100).optional()}),'query'),async(req,res)=>{
    const q=req.validated.query;
    const filter={};
    if(q.service) filter.services=q.service;
    if(q.city) filter.city=q.city;
    // Worker accounts are provisioned by admins; no public email/password fields.
    const result=await pagination(Worker,filter,q,'-__v');
    const users=await User.find({_id:{$in:result.items.map(w=>w.user)},active:true}).select('name').lean();
    const names=new Map(users.map(u=>[String(u._id),u.name]));
    result.items=result.items.filter(w=>names.has(String(w.user))).map(w=>({...w,name:names.get(String(w.user))}));
    res.json(result);
  });
  api.post('/workers',protect,admin,validate(workerInput),async(req,res)=>{
    const {city,services,...userDetails}=req.validated.body;
    const unique=[...new Set(services)];
    const result=await tx(async session=>{
      const count=await Service.countDocuments({_id:{$in:unique},active:true}).session(session);
      if(count!==unique.length) fail(400,'INVALID_SERVICE','All worker services must exist and be active');
      const user=await auth.register(userDetails,'worker',session);
      const [profile]=await Worker.create([{user:user._id,city,services:unique}],{session});
      return {user:auth.publicUser(user),profile};
    });
    res.status(201).json(result);
  });
  api.post('/slots',protect,worker,validate(slotInput),async(req,res)=>{
    const {startsAt,service}=req.validated.body;
    if(startsAt<=new Date() || startsAt.getTime()%3600000!==0)
      fail(400,'INVALID_SLOT','Slots must start on a future UTC hour boundary');
    const profile=await Worker.findOne({user:req.user._id,services:service});
    const svc=await Service.findOne({_id:service,active:true});
    if(!profile||!svc) fail(400,'INVALID_SERVICE','Worker is not assigned to this active service');
    const slot=await Slot.create({worker:req.user._id,service,startsAt,endsAt:new Date(startsAt.getTime()+3600000)});
    res.status(201).json(slot);
  });
  api.get('/slots',validate(page.extend({worker:objectId.optional(),service:objectId.optional(),from:isoDate.optional(),to:isoDate.optional()}),'query'),async(req,res)=>{
    const q=req.validated.query;
    const now=new Date();
    const from=q.from && q.from>now?q.from:now;
    if(q.to && q.to<=from) fail(400,'INVALID_RANGE','to must be later than from');
    const filter={startsAt:{$gt:from,...(q.to?{$lt:q.to}:{})}};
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
    result.items=result.items.map(bookings.publicBooking);
    res.json(result);
  });
  api.get('/bookings/:id',protect,validate(idParam,'params'),async(req,res)=>{
    const b=await Booking.findById(req.validated.params.id);
    if(!b) fail(404,'BOOKING_NOT_FOUND','Booking not found');
    if(!bookings.canRead(b,req.user)) fail(403,'FORBIDDEN','Booking belongs to another account');
    res.json(bookings.publicBooking(b));
  });
  for(const action of ['confirm','cancel','complete']){
    api.post('/bookings/:id/'+action,protect,validate(idParam,'params'),async(req,res)=>res.json(await bookings.transition(req.validated.params.id,req.user,action)));
  }
  api.post('/bookings/:id/reschedule',protect,customer,validate(idParam,'params'),validate(z.object({slotId:objectId}).strict()),async(req,res)=>{
    res.json(await bookings.reschedule(req.validated.params.id,req.validated.body.slotId,req.user));
  });
  api.get('/admin/stats',protect,admin,async(req,res)=>{
    const [users,services,counts]=await Promise.all([User.countDocuments(),Service.countDocuments(),Booking.aggregate([{$group:{_id:'$status',count:{$sum:1}}}])]);
    res.json({users,services,bookings:Object.fromEntries(counts.map(c=>[c._id,c.count]))});
  });
  return api;
}
module.exports={routes};
