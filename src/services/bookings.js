const { Slot, Booking, Service, Worker, User, Outbox, TestPayment } = require('../models');
const { tx } = require('../db');
const { fail } = require('../errors');
const same = (a,b) => String(a) === String(b);
const LIVE = ['HELD','CONFIRMED'];
const publicBooking = b => ({
  id:String(b._id),customer:String(b.customer),worker:String(b.worker),service:String(b.service),
  slot:String(b.slot),status:b.status,pricePaise:b.pricePaise,expiresAt:b.expiresAt,createdAt:b.createdAt,updatedAt:b.updatedAt
});
async function event(booking,eventName,session) {
  await Outbox.create([{booking:booking._id,event:eventName,payload:{bookingId:String(booking._id),status:booking.status}}],{session});
}
async function release(booking,session) {
  const updated = await Slot.updateOne({_id:booking.slot,activeBooking:booking._id},{$set:{activeBooking:null}},{session});
  if (updated.matchedCount !== 1) fail(409,'INVARIANT_CONFLICT','Booking no longer owns its slot');
}
async function expireInTx(booking,now,session) {
  if (!booking || booking.status !== 'HELD' || booking.expiresAt > now) return false;
  const updated = await Booking.updateOne({_id:booking._id,status:'HELD',expiresAt:{$lte:now}},{$set:{status:'EXPIRED',expiresAt:null}},{session});
  if (updated.modifiedCount !== 1) return false;
  await release(booking,session);
  booking.status='EXPIRED'; booking.expiresAt=null;
  await event(booking,'booking.expired',session);
  return true;
}
async function availableSlot(id,session,now) {
  const slot = await Slot.findById(id).session(session);
  if (!slot) fail(404,'SLOT_NOT_FOUND','Slot not found');
  if (slot.closed) fail(409,'SLOT_UNAVAILABLE','This slot is closed');
  if (slot.startsAt <= now) fail(409,'SLOT_PAST','Slot is no longer bookable');
  if (slot.activeBooking) {
    const existing = await Booking.findById(slot.activeBooking).session(session);
    if (!await expireInTx(existing,now,session)) fail(409,'SLOT_UNAVAILABLE','Slot is already booked');
  }
  const service = await Service.findOne({_id:slot.service,active:true}).session(session);
  const worker = await User.findOne({_id:slot.worker,role:'worker',active:true}).session(session);
  if (!service || !worker) fail(409,'SLOT_UNAVAILABLE','Service or worker is unavailable');
  return {slot,service};
}
async function claim(slotId,bookingId,session) {
  const updated = await Slot.updateOne({_id:slotId,activeBooking:null,closed:{$ne:true}},{$set:{activeBooking:bookingId}},{session});
  if (updated.modifiedCount !== 1) fail(409,'SLOT_UNAVAILABLE','Slot is already booked');
}
function replay(existing,slotId) {
  if (!same(existing.originalSlot,slotId)) fail(409,'IDEMPOTENCY_MISMATCH','Key has already been used for a different slot');
  return { booking:publicBooking(existing), replayed:true };
}
async function create(customer,slotId,key,cfg) {
  try {
    return await tx(async session => {
      const previous = await Booking.findOne({customer,idempotencyKey:key}).session(session);
      if (previous) return replay(previous,slotId);
      const now = new Date();
      const {slot,service} = await availableSlot(slotId,session,now);
      const expiresAt = new Date(Math.min(now.getTime()+cfg.holdSeconds*1000,slot.startsAt.getTime()));
      const booking = new Booking({customer,worker:slot.worker,service:slot.service,slot:slot._id,originalSlot:slot._id,
        status:'HELD',pricePaise:service.pricePaise,expiresAt,idempotencyKey:key});
      await claim(slot._id,booking._id,session);
      await booking.save({session});
      await event(booking,'booking.held',session);
      return {booking:publicBooking(booking),replayed:false};
    });
  } catch (err) {
    if (err.code === 11000) {
      const previous = await Booking.findOne({customer,idempotencyKey:key});
      if (previous) return replay(previous,slotId);
      fail(409,'SLOT_UNAVAILABLE','Slot is already booked');
    }
    throw err;
  }
}
function canRead(b,user) {
  return user.role==='admin' || (user.role==='customer' && same(b.customer,user._id)) || (user.role==='worker' && same(b.worker,user._id));
}
function canCustomer(b,user) { return user.role==='customer' && same(b.customer,user._id); }
function requireLive(b,now) {
  if (!LIVE.includes(b.status) || (b.status==='HELD' && b.expiresAt <= now)) fail(409,'INVALID_STATE','Booking is not active');
}
async function transition(id,user,action) {
  return tx(async session => {
    const b = await Booking.findById(id).session(session);
    if (!b) fail(404,'BOOKING_NOT_FOUND','Booking not found');
    if (!canRead(b,user)) fail(403,'FORBIDDEN','Booking belongs to another account');
    const now = new Date();
    const slot = await Slot.findById(b.slot).session(session);
    if (!slot) fail(409,'INVARIANT_CONFLICT','Booking slot missing');
    if (action==='confirm') {
      if (!canCustomer(b,user)) fail(403,'FORBIDDEN','Only the owning customer may confirm');
      if (b.status==='CONFIRMED') return publicBooking(b);
      requireLive(b,now);
      if (b.status!=='HELD' || slot.startsAt<=now) fail(409,'INVALID_STATE','Reservation cannot be confirmed');
      b.status='CONFIRMED';
    } else if (action==='cancel') {
      if (b.status==='CANCELLED') return publicBooking(b);
      requireLive(b,now);
      if (slot.startsAt<=now) fail(409,'INVALID_STATE','Booking has already started');
      b.status='CANCELLED';
      await release(b,session);
      await TestPayment.updateOne({booking:b._id,status:{$in:['READY','PAID']}},{$set:{status:'REVIEW'}},{session});
    } else if (action==='complete') {
      if (user.role!=='worker' || !same(b.worker,user._id)) fail(403,'FORBIDDEN','Only the assigned worker may complete');
      if (b.status==='COMPLETED') return publicBooking(b);
      if (b.status!=='CONFIRMED' || slot.startsAt>now) fail(409,'INVALID_STATE','Only started confirmed bookings can be completed');
      b.status='COMPLETED';
    } else fail(400,'INVALID_ACTION','Unknown action');
    b.expiresAt=null;
    await b.save({session});
    await event(b,'booking.'+b.status.toLowerCase(),session);
    return publicBooking(b);
  });
}
async function reschedule(id,newSlotId,user) {
  return tx(async session => {
    const b = await Booking.findById(id).session(session);
    if (!b) fail(404,'BOOKING_NOT_FOUND','Booking not found');
    if (!canCustomer(b,user)) fail(403,'FORBIDDEN','Only the owning customer may reschedule');
    const now = new Date();
    requireLive(b,now);
    const oldSlot = await Slot.findById(b.slot).session(session);
    if (!oldSlot || oldSlot.startsAt<=now) fail(409,'INVALID_STATE','Booking has already started');
    if (same(b.slot,newSlotId)) return publicBooking(b);
    const {slot} = await availableSlot(newSlotId,session,now);
    if (!same(slot.worker,b.worker) || !same(slot.service,b.service)) fail(409,'DIFFERENT_SERVICE','Reschedule must use the same worker and service');
    await claim(slot._id,b._id,session);
    await release(b,session);
    b.slot=slot._id;
    if (b.status==='HELD') b.expiresAt=new Date(Math.min(b.expiresAt.getTime(),slot.startsAt.getTime()));
    await b.save({session});
    await event(b,'booking.rescheduled',session);
    return publicBooking(b);
  });
}
async function expireBatch(limit=100) {
  const candidates = await Booking.find({status:'HELD',expiresAt:{$lte:new Date()}}).sort({expiresAt:1}).limit(limit).select('_id').lean();
  let count=0;
  for (const { _id } of candidates) {
    const changed = await tx(async session => expireInTx(await Booking.findById(_id).session(session),new Date(),session));
    if (changed) count++;
  }
  return count;
}
module.exports={create,transition,reschedule,expireBatch,publicBooking,canRead,same};
