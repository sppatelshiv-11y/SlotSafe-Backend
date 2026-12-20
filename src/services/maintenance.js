const {User,Booking,Maintenance}=require('../models');
const {expireBatch}=require('./bookings');
const {dispatchBatch}=require('./outbox');
const {capabilities,sendEmail}=require('./providers');
async function notifyBooking(cfg,logger,event){
  if(!cfg.integrations?.notifications){logger.info({eventId:event.eventId,event:event.event},'Demo notification');return;}
  if(!capabilities(cfg).email)throw Error('Notification provider is not configured');
  if(!['booking.confirmed','booking.cancelled','booking.rescheduled','booking.completed'].includes(event.event))return;
  const b=await Booking.findById(event.bookingId).select('customer').lean();
  if(!b)return;
  const customer=await User.findOne({_id:b.customer,active:true,emailVerifiedAt:{$ne:null}}).select('email emailVerifiedAt').lean();
  if(!customer?.emailVerifiedAt)return;
  await sendEmail(cfg,customer.email,'SlotSafe appointment update','Your booking '+event.bookingId+' was '+event.event.split('.')[1]+'. Sign in to SlotSafe to view the appointment. This is a portfolio demo.','booking-'+event.eventId);
}
async function runTask(name,cfg,logger){
  try{
    const count=name==='expire'?await expireBatch(100):await dispatchBatch(e=>notifyBooking(cfg,logger,e),100);
    await Maintenance.updateOne({_id:name},{$set:{lastSuccess:new Date(),[name==='expire'?'expired':'dispatched']:count}},{upsert:true});
    return count;
  }catch(e){await Maintenance.updateOne({_id:name},{$set:{lastFailure:new Date()}},{upsert:true}).catch(()=>{});throw e;}
}
function inlineMaintenance(cfg,logger){
  let pending=null,closed=false;
  async function tick(){if(closed||pending)return;pending=(async()=>{for(const name of ['expire','notify'])try{await runTask(name,cfg,logger);}catch{logger.error({task:name},'Maintenance task failed');}})();try{await pending;}finally{pending=null;}}
  const timer=setInterval(tick,5000);timer.unref();tick();
  return async()=>{closed=true;clearInterval(timer);await pending;};
}
module.exports={notifyBooking,runTask,inlineMaintenance};
