const { Schema, model } = require('mongoose');
const ref = (name, extra = {}) => ({ type: Schema.Types.ObjectId, ref: name, required: true, ...extra });
const userSchema = new Schema({
  name: { type: String, required: true },
  email: { type: String, required: true, unique: true, lowercase: true },
  passwordHash: { type: String, required: true, select: false },
  role: { type: String, enum: ['customer','worker','admin'], default: 'customer' },
  active: { type: Boolean, default: true }
}, { timestamps: true });
const serviceSchema = new Schema({
  name: { type: String, required: true, unique: true },
  description: { type: String, required: true },
  pricePaise: { type: Number, min: 0, required: true },
  active: { type: Boolean, default: true }
}, { timestamps: true });
const workerSchema = new Schema({
  user: ref('User', { unique: true }),
  services: [{ type: Schema.Types.ObjectId, ref: 'Service' }],
  city: { type: String, required: true }
}, { timestamps: true });
workerSchema.index({ services: 1, city: 1 });
const slotSchema = new Schema({
  worker: ref('User'),
  service: ref('Service'),
  startsAt: { type: Date, required: true },
  endsAt: { type: Date, required: true },
  activeBooking: ref('Booking', { required: false, default: null })
}, { timestamps: true });
slotSchema.index({ worker: 1, startsAt: 1 }, { unique: true });
slotSchema.index({ service: 1, startsAt: 1 });
const bookingSchema = new Schema({
  customer: ref('User'), worker: ref('User'), service: ref('Service'),
  slot: ref('Slot'), originalSlot: ref('Slot'),
  pricePaise: { type: Number, required: true },
  status: { type: String, enum: ['HELD','CONFIRMED','CANCELLED','EXPIRED','COMPLETED'], required: true },
  expiresAt: { type: Date, default: null },
  idempotencyKey: { type: String, required: true, select: false }
}, { timestamps: true });
bookingSchema.index({ customer: 1, idempotencyKey: 1 }, { unique: true });
bookingSchema.index({ status: 1, expiresAt: 1 });
bookingSchema.index({ customer: 1, createdAt: -1, _id: -1 });
bookingSchema.index({ worker: 1, createdAt: -1, _id: -1 });
// The slot's conditional ownership update is the serialization point.
bookingSchema.index({ slot: 1, status: 1 });
const outboxSchema = new Schema({
  booking: ref('Booking'), event: { type: String, required: true },
  payload: { type: Schema.Types.Mixed, required: true },
  sentAt: { type: Date, default: null },
  lockUntil: { type: Date, default: null },
  lockToken: { type: String, default: null },
  attempts: { type: Number, default: 0 },
  nextAttemptAt: { type: Date, default: Date.now }
}, { timestamps: true });
outboxSchema.index({ sentAt: 1, nextAttemptAt: 1, lockUntil: 1 });
module.exports = {
  User: model('User', userSchema), Service: model('Service', serviceSchema),
  Worker: model('Worker', workerSchema), Slot: model('Slot', slotSchema),
  Booking: model('Booking', bookingSchema), Outbox: model('Outbox', outboxSchema)
};
