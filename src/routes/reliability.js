const {z}=require('zod');
const {rateLimit}=require('express-rate-limit');
const {Audit,Review,Booking,Maintenance,Outbox,TestPayment,Slot}=require('../models');
const {validate,page,idParam,objectId}=require('../middleware');
const {fail}=require('../errors');
const {capabilities}=require('../services/providers');
const verify=require('../services/contact-verification');
const payment=require('../services/test-payments');
function mountReliability(api,cfg,{protect,admin,worker,customer}){
  const limiter=rateLimit({windowMs:15*60*1000,limit:30,standardHeaders:'draft-7',legacyHeaders:false,
    handler:(req,res)=>res.status(429).json({error:{code:'RATE_LIMIT',message:'Too many requests. Try later.'}})});
  api.get('/capabilities',(req,res)=>res.json(capabilities(cfg)));
  api.get('/verification/status',protect,async(req,res)=>res.json(await verify.status(req.user,cfg)));
  const channel=z.enum(['email','sms']);
  api.post('/verification/start',protect,limiter,validate(z.object({channel,phone:z.string().regex(/^\+[1-9]\d{7,14}$/).optional(),consent:z.literal(true)}).strict().refine(v=>v.channel==='email'||!!v.phone,'Phone required')),async(req,res)=>res.json(await verify.start(req.user,cfg,req.validated.body)));
  api.post('/verification/check',protect,limiter,validate(z.object({channel,code:z.string().regex(/^\d{6}$/)}).strict()),async(req,res)=>res.json(await verify.check(req.user,cfg,req.validated.body)));
  api.get('/admin/audit',protect,admin,validate(page,'query'),async(req,res)=>{
    const {page:p,limit}=req.validated.query;
    const [items,total]=await Promise.all([Audit.find().sort({createdAt:-1,_id:-1}).skip((p-1)*limit).limit(limit).lean(),Audit.countDocuments()]);
    res.json({items,total,page:p,limit});
  });
  api.get('/admin/operations',protect,admin,async(req,res)=>{
    const now=new Date(),[tasks,overdue,queue,stale,review]=await Promise.all([Maintenance.find().lean(),Booking.countDocuments({status:'HELD',expiresAt:{$lte:now}}),Outbox.countDocuments({sentAt:null}),TestPayment.countDocuments({status:'CREATING',lockUntil:{$lte:now}}),TestPayment.countDocuments({status:{$in:['REVIEW','ERROR']}})]);
    res.json({tasks:tasks.map(t=>({name:t._id,lastSuccess:t.lastSuccess,lastFailure:t.lastFailure,healthy:!!t.lastSuccess&&Date.now()-new Date(t.lastSuccess).getTime()<30000&&(!t.lastFailure||t.lastSuccess>=t.lastFailure),count:t.expired||t.dispatched||0})),overdueHolds:overdue,pendingOutbox:queue,testPaymentsNeedingReview:stale+review,providers:capabilities(cfg)});
  });
  api.post('/bookings/:id/review',protect,customer,validate(idParam,'params'),validate(z.object({rating:z.number().int().min(1).max(5),comment:z.string().trim().max(500).default('')}).strict()),async(req,res)=>{
    const b=await Booking.findOne({_id:req.validated.params.id,customer:req.user._id,status:'COMPLETED'});
    if(!b)fail(409,'REVIEW_NOT_ALLOWED','Only the owning customer may review a completed booking');
    const r=await Review.create({booking:b._id,worker:b.worker,service:b.service,customer:req.user._id,...req.validated.body});
    res.status(201).json({rating:r.rating,comment:r.comment});
  });
  api.get('/bookings/:id/review',protect,customer,validate(idParam,'params'),async(req,res)=>{
    const r=await Review.findOne({booking:req.validated.params.id,customer:req.user._id}).select('rating comment').lean();res.json(r||null);
  });
  api.get('/workers/:id/reviews',validate(idParam,'params'),validate(page,'query'),async(req,res)=>{
    const {page:p,limit}=req.validated.query,filter={worker:req.validated.params.id};
    const [items,total]=await Promise.all([Review.find(filter).select('rating comment createdAt -_id').sort({createdAt:-1}).skip((p-1)*limit).limit(limit).lean(),Review.countDocuments(filter)]);
    res.json({items,total,page:p,limit});
  });
  api.post('/workers/me/slots/:id/close',protect,worker,validate(idParam,'params'),async(req,res)=>{
    const result=await Slot.updateOne({_id:req.validated.params.id,worker:req.user._id,startsAt:{$gt:new Date()},closed:{$ne:true},activeBooking:null},{$set:{closed:true}});
    if(result.modifiedCount!==1)fail(409,'SLOT_NOT_CLOSABLE','Only your own future unused slot can be closed. Existing reservations are preserved.');
    res.json({closed:true});
  });
  api.get('/workers/me/summary',protect,worker,async(req,res)=>{
    const [result,reviews]=await Promise.all([Booking.aggregate([{$match:{worker:req.user._id,status:'COMPLETED'}},{$group:{_id:null,count:{$sum:1},valuePaise:{$sum:'$pricePaise'}}}]),Review.aggregate([{$match:{worker:req.user._id}},{$group:{_id:null,count:{$sum:1},rating:{$avg:'$rating'}}}])]);
    res.json({completed:result[0]?.count||0,completedValuePaise:result[0]?.valuePaise||0,rating:reviews[0]?.rating||null,reviews:reviews[0]?.count||0});
  });
  api.get('/bookings/:id/payment',protect,customer,validate(idParam,'params'),async(req,res)=>res.json(await payment.get(req.validated.params.id,req.user,cfg)));
  api.post('/bookings/:id/payment/order',protect,customer,limiter,validate(idParam,'params'),async(req,res)=>res.json(await payment.createOrder(req.validated.params.id,req.user,cfg)));
  api.post('/bookings/:id/payment/refresh',protect,customer,limiter,validate(idParam,'params'),async(req,res)=>res.json(await payment.refresh(req.validated.params.id,req.user,cfg)));
  api.post('/bookings/:id/payment/verify',protect,customer,limiter,validate(idParam,'params'),validate(z.object({razorpay_order_id:z.string().regex(/^order_[A-Za-z0-9]+$/).max(80),razorpay_payment_id:z.string().regex(/^pay_[A-Za-z0-9]+$/).max(80),razorpay_signature:z.string().regex(/^[a-fA-F0-9]{64}$/)}).strict()),async(req,res)=>res.json(await payment.refresh(req.validated.params.id,req.user,cfg,req.validated.body)));
}
module.exports={mountReliability};
