const {randomUUID,createHmac}=require('crypto');
const {Booking,TestPayment}=require('../models');
const {fail}=require('../errors');
const {tx}=require('../db');
const {capabilities,razorpay}=require('./providers');
const {hexEqual}=require('./contact-verification');
const orderPattern=/^order_[A-Za-z0-9]+$/;
const paymentPattern=/^pay_[A-Za-z0-9]+$/;
function signatureValid(secret,orderId,paymentId,signature){
  return hexEqual(createHmac('sha256',secret).update(orderId+'|'+paymentId).digest('hex'),signature);
}
function matchingPayment(p,record){
  return p&&paymentPattern.test(p.id||'')&&p.order_id===record.orderId&&p.currency==='INR'&&p.amount===record.amount&&p.status==='captured'&&p.captured===true&&Number(p.amount_refunded||0)===0;
}
const view=(record,cfg)=>record?{status:record.status,mode:'TEST',amount:record.amount,currency:'INR',orderId:record.orderId,paymentId:record.paymentId,verifiedAt:record.verifiedAt,key:capabilities(cfg).payment?cfg.integrations.razorpayKey:null}:null;
async function owned(id,user){
  const b=await Booking.findOne({_id:id,customer:user._id});
  if(!b)fail(404,'BOOKING_NOT_FOUND','Booking not found');
  return b;
}
async function get(id,user,cfg){await owned(id,user);return view(await TestPayment.findOne({booking:id}),cfg);}
async function createOrder(id,user,cfg){
  if(!capabilities(cfg).payment)fail(503,'PAYMENT_DISABLED','Test payments unavailable');
  const b=await owned(id,user);
  if(!['CONFIRMED','COMPLETED'].includes(b.status)||b.pricePaise<100)fail(409,'PAYMENT_NOT_AVAILABLE','Only confirmed or completed appointments of at least ₹1 support test checkout');
  const existing=await TestPayment.findOne({booking:id});
  if(existing){
    if(existing.status==='READY'||existing.status==='PAID')return view(existing,cfg);
    fail(409,'PAYMENT_REVIEW','Order creation is already in progress or needs manual test-mode review');
  }
  const token=randomUUID();
  let record;
  try{record=await TestPayment.create({booking:id,customer:user._id,amount:b.pricePaise,mode:'TEST',status:'CREATING',lockToken:token,lockUntil:new Date(Date.now()+60000)});}
  catch(e){if(e.code===11000)fail(409,'PAYMENT_BUSY','An order is already being prepared. Refresh its status.');throw e;}
  try{
    const o=await razorpay(cfg,'orders','POST',{amount:b.pricePaise,currency:'INR',receipt:'ss_'+String(b._id),notes:{purpose:'SlotSafe test checkout'}});
    if(!orderPattern.test(o.id||'')||o.currency!=='INR'||o.amount!==record.amount)fail(502,'ORDER_RESPONSE','Invalid order returned by payment provider');
    record=await TestPayment.findOneAndUpdate({_id:record._id,lockToken:token},{$set:{orderId:o.id,status:'READY',lockToken:null,lockUntil:null}},{new:true});
    if(!record)fail(409,'PAYMENT_REVIEW','Order creation needs manual review');
    return view(record,cfg);
  }catch(e){
    // A timed-out POST may have created an order. Do not blindly create a second order.
    await TestPayment.updateOne({booking:id,lockToken:token},{$set:{status:'ERROR',lockToken:null,lockUntil:null}});
    throw e;
  }
}
async function refresh(id,user,cfg,callback){
  if(!capabilities(cfg).payment)fail(503,'PAYMENT_DISABLED','Test payments unavailable');
  const b=await owned(id,user),record=await TestPayment.findOne({booking:id});
  if(!record?.orderId)fail(409,'NO_PAYMENT_ORDER','No test payment order exists');
  if(callback){
    if(callback.razorpay_order_id!==record.orderId||!signatureValid(cfg.integrations.razorpaySecret,record.orderId,callback.razorpay_payment_id,callback.razorpay_signature))
      fail(400,'INVALID_PAYMENT_SIGNATURE','Payment signature invalid');
  }
  let items;
  if(callback){items=[await razorpay(cfg,'payments/'+callback.razorpay_payment_id)];}
  else{const data=await razorpay(cfg,'orders/'+record.orderId+'/payments');items=Array.isArray(data.items)?data.items:[];}
  const paid=items.find(p=>matchingPayment(p,record));
  if(!paid){
    if(callback)fail(409,'PAYMENT_NOT_CAPTURED','Payment is not captured yet. Refresh payment status.');
    if(record.status==='PAID'){const changed=await TestPayment.findOneAndUpdate({_id:record._id,status:'PAID'},{$set:{status:'REVIEW'}},{new:true});return view(changed||record,cfg);}
    return view(record,cfg);
  }
  const updated=await tx(async session=>{
    // Both booking cancellation and payment refresh update the booking, so a concurrent cancellation cannot be missed.
    const latest=await Booking.findOneAndUpdate({_id:b._id,customer:user._id},{$inc:{paymentRevision:1}},{new:true,session});
    if(!latest)fail(404,'BOOKING_NOT_FOUND','Booking not found');
    const status=['CONFIRMED','COMPLETED'].includes(latest.status)?'PAID':'REVIEW';
    const result=await TestPayment.findOneAndUpdate({_id:record._id,$or:[{paymentId:null},{paymentId:paid.id}]},{$set:{paymentId:paid.id,status,verifiedAt:new Date()}},{new:true,session});
    if(!result)fail(409,'PAYMENT_REVIEW','Test payment needs manual review');
    return result;
  });
  return view(updated,cfg);
}
module.exports={view,signatureValid,matchingPayment,get,createOrder,refresh};
