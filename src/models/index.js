const { Schema, model } = require('mongoose');
const ref = (name, extra = {}) => ({ type: Schema.Types.ObjectId, ref: name, required: true, ...extra });
const userSchema = new Schema({
  name: { type: String, required: true },
  email: { type: String, required: true, unique: true, lowercase: true },
  passwordHash: { type: String, required: true, select: false },
  role: { type: String, enum: ['customer','worker','admin'], default: 'customer' },
  active: { type: Boolean, default: true },
  emailVerifiedAt:{type:Date,default:null},
  phone:{type:String,default:null},
  phoneVerifiedAt:{type:Date,default:null}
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
  city: { type: String, required: true },
  // Existing administrator-provisioned profiles remain approved; new public applications explicitly start PENDING.
  approvalStatus: { type: String, enum: ['PENDING','APPROVED','REJECTED'], default: 'APPROVED', required: true },
  reviewedAt: { type: Date, default: null },
  reviewedBy: ref('User', { required: false, default: null }),
  approvalMethod: {type:String,enum:['MANUAL','AUTO'],default:'MANUAL'},
  phone: {type:String,default:null},
  emailVerifiedAt: {type:Date,default:null},
  phoneVerifiedAt: {type:Date,default:null},
  revision: {type:Number,default:0},
  experienceYears:{type:Number,min:0,max:60,default:0},
  bio:{type:String,maxlength:500,default:''}
}, { timestamps: true });
workerSchema.index({ services: 1, city: 1 });
workerSchema.index({ approvalStatus: 1, createdAt: -1, _id: -1 });
// Unverified duplicate phones are a review signal, never an automatic rejection.
workerSchema.index({phone:1});
const serviceRequestSchema = new Schema({
  worker:ref('User'),
  services:[{type:Schema.Types.ObjectId,ref:'Service'}],
  status:{type:String,enum:['PENDING','APPROVED','REJECTED'],default:'PENDING',required:true},
  reviewedAt:{type:Date,default:null},
  reviewedBy:ref('User',{required:false,default:null})
},{timestamps:true});
serviceRequestSchema.index({worker:1},{unique:true,partialFilterExpression:{status:'PENDING'}});
serviceRequestSchema.index({status:1,createdAt:-1,_id:-1});
const slotSchema = new Schema({
  worker: ref('User'),
  service: ref('Service'),
  startsAt: { type: Date, required: true },
  endsAt: { type: Date, required: true },
  activeBooking: ref('Booking', { required: false, default: null }),
  closed: {type:Boolean,default:false}
}, { timestamps: true });
slotSchema.index({ worker: 1, startsAt: 1 }, { unique: true });
slotSchema.index({ service: 1, startsAt: 1 });
const bookingSchema = new Schema({
  customer: ref('User'), worker: ref('User'), service: ref('Service'),
  slot: ref('Slot'), originalSlot: ref('Slot'),
  pricePaise: { type: Number, required: true },
  status: { type: String, enum: ['HELD','CONFIRMED','CANCELLED','EXPIRED','COMPLETED'], required: true },
  expiresAt: { type: Date, default: null },
  idempotencyKey: { type: String, required: true, select: false },
  paymentRevision:{type:Number,default:0,select:false}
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
const otpSchema=new Schema({
  user:ref('User'), channel:{type:String,enum:['email','sms'],required:true},
  target:{type:String,required:true,select:false}, nonce:{type:String,required:true},
  digest:{type:String,select:false}, providerSid:{type:String,select:false},
  expiresAt:{type:Date,required:true}, attempts:{type:Number,default:0},
  ready:{type:Boolean,default:false}, consumed:{type:Boolean,default:false}
},{timestamps:true});
otpSchema.index({user:1,channel:1},{unique:true});
otpSchema.index({expiresAt:1},{expireAfterSeconds:0});
const throttleSchema=new Schema({_id:String,expiresAt:{type:Date,required:true}});
throttleSchema.index({expiresAt:1},{expireAfterSeconds:0});
const auditSchema=new Schema({actor:ref('User'),action:{type:String,required:true},target:{type:String,required:true},details:{type:Schema.Types.Mixed,default:{}}},{timestamps:true});
auditSchema.index({createdAt:-1});
const reviewSchema=new Schema({booking:ref('Booking',{unique:true}),customer:ref('User'),worker:ref('User'),service:ref('Service'),rating:{type:Number,min:1,max:5,required:true},comment:{type:String,maxlength:500,default:''}},{timestamps:true});
reviewSchema.index({worker:1,createdAt:-1});
const paymentSchema=new Schema({booking:ref('Booking',{unique:true}),customer:ref('User'),amount:{type:Number,required:true},currency:{type:String,default:'INR'},mode:{type:String,default:'TEST'},status:{type:String,enum:['CREATING','READY','PAID','REVIEW','ERROR'],required:true},orderId:{type:String,default:null},paymentId:{type:String,default:null},lockUntil:{type:Date,default:null},lockToken:{type:String,default:null},verifiedAt:{type:Date,default:null}},{timestamps:true});
paymentSchema.index({orderId:1},{unique:true,partialFilterExpression:{orderId:{$type:'string'}}});
paymentSchema.index({paymentId:1},{unique:true,partialFilterExpression:{paymentId:{$type:'string'}}});
const maintenanceSchema=new Schema({_id:String,lastSuccess:{type:Date},lastFailure:{type:Date},expired:{type:Number,default:0},dispatched:{type:Number,default:0}});
module.exports = {
  OtpChallenge:model('OtpChallenge',otpSchema),OtpThrottle:model('OtpThrottle',throttleSchema),
  Audit:model('Audit',auditSchema), Review:model('Review',reviewSchema),TestPayment:model('TestPayment',paymentSchema),Maintenance:model('Maintenance',maintenanceSchema),
  User: model('User', userSchema), Service: model('Service', serviceSchema),
  Worker: model('Worker', workerSchema), ServiceRequest:model('ServiceRequest',serviceRequestSchema), Slot: model('Slot', slotSchema),
  Booking: model('Booking', bookingSchema), Outbox: model('Outbox', outboxSchema)
};
