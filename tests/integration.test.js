const mongoose=require('mongoose');
const request=require('supertest');
const {randomUUID}=require('crypto');
const {config}=require('../src/config');
const {connectDB}=require('../src/db');
const {createApp}=require('../src/app');
const {User,Service,Worker,Slot,Booking,Outbox}=require('../src/models');
const {register,login}=require('../src/services/auth');
const {expireBatch}=require('../src/services/bookings');
const {dispatchBatch}=require('../src/services/outbox');

const testUri=process.env.TEST_MONGO_URI;
const redisUrl=process.env.TEST_REDIS_URL;
const dbName='slotsafe_test_'+randomUUID().replace(/-/g,'');
const password='Test-password-123!';
let app,cfg,alice,bob,worker,admin,service,tokens;
const token=(u)=>'Bearer '+tokens[u];
const key=()=>randomUUID();
const slotAt=async(offset=2)=>{
  const time=Math.ceil(Date.now()/3600000)*3600000+offset*3600000;
  return Slot.create({worker:worker._id,service:service._id,startsAt:new Date(time),endsAt:new Date(time+3600000)});
};
function book(slot,who='alice',k=key()){
  return request(app).post('/api/bookings').set('Authorization',token(who)).set('Idempotency-Key',k).send({slotId:String(slot._id)});
}
function action(id,name,who='alice',data={}){
  return request(app).post('/api/bookings/'+id+'/'+name).set('Authorization',token(who)).send(data);
}
beforeAll(async()=>{
  if(!testUri)throw Error('TEST_MONGO_URI required; run docker compose --profile test run --rm test');
  cfg=config({JWT_SECRET:'integration-test-secret-'.repeat(3),MONGO_URI:testUri,REDIS_URL:redisUrl||'redis://127.0.0.1:6379',
    CACHE_ENABLED:redisUrl?'true':'false',CACHE_PREFIX:dbName,AUTH_RATE_LIMIT:'1000',LOG_LEVEL:'silent',HOLD_SECONDS:'300'});
  await connectDB(testUri,{dbName});
  app=createApp(cfg);
  if(redisUrl){
    for(let i=0;i<100&&app.locals.cache.redis.status!=='ready';i++)await new Promise(r=>setTimeout(r,50));
    if(app.locals.cache.redis.status!=='ready')throw Error('Test Redis unavailable');
  }
  [alice,bob,worker,admin]=await Promise.all([
    register({name:'Alice',email:'alice@test.invalid',password}),
    register({name:'Bob',email:'bob@test.invalid',password}),
    register({name:'Worker',email:'worker@test.invalid',password},'worker'),
    register({name:'Admin',email:'admin@test.invalid',password},'admin')
  ]);
  service=await Service.create({name:'AC',description:'AC repair service',pricePaise:49900});
  await Worker.create({user:worker._id,services:[service._id],city:'Bhopal'});
  tokens={};
  for(const [name,u] of Object.entries({alice,bob,worker,admin}))tokens[name]=(await login({email:u.email,password},cfg)).token;
});
beforeEach(async()=>{
  await Promise.all([Slot.deleteMany({}),Booking.deleteMany({}),Outbox.deleteMany({})]);
});
afterAll(async()=>{
  if(app)app.locals.cache.close();
  if(mongoose.connection.readyState===1 && mongoose.connection.name===dbName)await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});
describe('API and authorization',()=>{
  test('health is public',async()=>expect((await request(app).get('/api/health')).status).toBe(200));
  test('ready reports database ready',async()=>expect((await request(app).get('/api/ready')).body.database).toBe('connected'));
  test('unknown route returns structured 404',async()=>expect((await request(app).get('/nope')).body.error.code).toBe('NOT_FOUND'));
  test('missing token rejected',async()=>expect((await request(app).get('/api/bookings')).status).toBe(401));
  test('invalid token rejected',async()=>expect((await request(app).get('/api/bookings').set('Authorization','Bearer broken')).status).toBe(401));
  test('customer cannot provision admin',async()=>expect((await request(app).post('/api/auth/register').send({name:'Test',email:'new@test.invalid',password,role:'admin'})).status).toBe(400));
  test('register and login new customer',async()=>{
    const res=await request(app).post('/api/auth/register').send({name:'New',email:'new@test.invalid',password});
    expect(res.status).toBe(201);expect(res.body.role).toBe('customer');expect(res.body.passwordHash).toBeUndefined();
    const auth=await request(app).post('/api/auth/login').send({email:'new@test.invalid',password});
    expect(auth.status).toBe(200);expect(auth.body.token).toBeTruthy();
  });
  test('duplicate email returns conflict',async()=>expect((await request(app).post('/api/auth/register').send({name:'Alice',email:alice.email,password})).status).toBe(409));
  test('bad credentials return 401',async()=>expect((await request(app).post('/api/auth/login').send({email:alice.email,password:'wrong-password'})).status).toBe(401));
  test('customer cannot create services',async()=>expect((await request(app).post('/api/services').set('Authorization',token('alice')).send({name:'Other',description:'test service',pricePaise:100})).status).toBe(403));
  test('admin can create services and invalidates cache',async()=>{
    await request(app).get('/api/services');
    const res=await request(app).post('/api/services').set('Authorization',token('admin')).send({name:'Plumbing',description:'Plumbing service',pricePaise:30000});
    expect(res.status).toBe(201);const list=await request(app).get('/api/services');
    expect(list.body.items.some(s=>s.name==='Plumbing')).toBe(true);
  });
  test('admin stats restricted to admins',async()=>{
    expect((await request(app).get('/api/admin/stats').set('Authorization',token('alice'))).status).toBe(403);
    expect((await request(app).get('/api/admin/stats').set('Authorization',token('admin'))).status).toBe(200);
  });
  test('worker can publish slot but not duplicate hour',async()=>{
    const date=new Date(Math.ceil(Date.now()/3600000)*3600000+3600000).toISOString();
    const send=()=>request(app).post('/api/slots').set('Authorization',token('worker')).send({service:String(service._id),startsAt:date});
    expect((await send()).status).toBe(201);expect((await send()).status).toBe(409);
  });
  test('malformed slot date rejected',async()=>expect((await request(app).post('/api/slots').set('Authorization',token('worker')).send({service:String(service._id),startsAt:'bad'})).status).toBe(400));
  test('malformed object id rejected',async()=>expect((await request(app).get('/api/services/wrong')).status).toBe(400));
  (redisUrl?test:test.skip)('second service read is cache hit',async()=>{
    const a=await request(app).get('/api/services?page=1&limit=7');
    const b=await request(app).get('/api/services?page=1&limit=7');
    expect(a.status).toBe(200);expect(b.headers['x-cache']).toBe('HIT');expect(b.body).toEqual(a.body);
  });
});
describe('Booking correctness',()=>{
  test('booking requires idempotency key',async()=>{
    const s=await slotAt();
    expect((await request(app).post('/api/bookings').set('Authorization',token('alice')).send({slotId:String(s._id)})).status).toBe(400);
  });
  test('worker cannot book customer slot',async()=>expect((await book(await slotAt(),'worker')).status).toBe(403));
  test('creates held booking and links slot atomically',async()=>{
    const s=await slotAt(),r=await book(s);
    expect(r.status).toBe(201);expect(r.body.booking.status).toBe('HELD');
    expect(String((await Slot.findById(s._id)).activeBooking)).toBe(r.body.booking.id);
    expect(await Outbox.countDocuments({booking:r.body.booking.id,event:'booking.held'})).toBe(1);
  });
  test('same logical request replays original booking',async()=>{
    const s=await slotAt(),k=key(),a=await book(s,'alice',k),b=await book(s,'alice',k);
    expect(a.status).toBe(201);expect(b.status).toBe(200);expect(b.body.booking.id).toBe(a.body.booking.id);
    expect(await Booking.countDocuments()).toBe(1);
  });
  test('same key with different slot rejected',async()=>{
    const s=await slotAt(),t=await slotAt(3),k=key();
    await book(s,'alice',k);expect((await book(t,'alice',k)).status).toBe(409);
  });
  test('40 simultaneous different requests: one winner, no duplicate active booking',async()=>{
    const s=await slotAt();
    const r=await Promise.all(Array.from({length:40},(_,i)=>book(s,i%2?'alice':'bob')));
    expect(r.filter(x=>x.status===201)).toHaveLength(1);
    expect(r.filter(x=>x.status===409)).toHaveLength(39);
    expect(await Booking.countDocuments({slot:s._id,status:{$in:['HELD','CONFIRMED']}})).toBe(1);
  });
  test('10 concurrent identical requests: one create and nine replays',async()=>{
    const s=await slotAt(),k=key();
    const r=await Promise.all(Array.from({length:10},()=>book(s,'alice',k)));
    expect(r.filter(x=>x.status===201)).toHaveLength(1);
    expect(r.filter(x=>x.status===200)).toHaveLength(9);
    expect(new Set(r.map(x=>x.body.booking.id)).size).toBe(1);
  });
  test('customer cannot read or cancel another customer booking',async()=>{
    const b=(await book(await slotAt())).body.booking;
    expect((await request(app).get('/api/bookings/'+b.id).set('Authorization',token('bob'))).status).toBe(403);
    expect((await action(b.id,'cancel','bob')).status).toBe(403);
  });
  test('customer listing does not leak other bookings',async()=>{
    await book(await slotAt(),'alice');await book(await slotAt(3),'bob');
    const res=await request(app).get('/api/bookings').set('Authorization',token('alice'));
    expect(res.body.total).toBe(1);
  });
  test('confirm is idempotent and retains slot ownership',async()=>{
    const s=await slotAt(),b=(await book(s)).body.booking;
    expect((await action(b.id,'confirm')).body.status).toBe('CONFIRMED');
    expect((await action(b.id,'confirm')).status).toBe(200);
    expect(String((await Slot.findById(s._id)).activeBooking)).toBe(b.id);
  });
  test('expired reservation cannot be confirmed',async()=>{
    const b=(await book(await slotAt())).body.booking;
    await Booking.updateOne({_id:b.id},{$set:{expiresAt:new Date(Date.now()-1000)}});
    expect((await action(b.id,'confirm')).status).toBe(409);
  });
  test('cancellation releases slot for another customer',async()=>{
    const s=await slotAt(),b=(await book(s)).body.booking;
    expect((await action(b.id,'cancel')).body.status).toBe('CANCELLED');
    expect((await Slot.findById(s._id)).activeBooking).toBeNull();
    expect((await book(s,'bob')).status).toBe(201);
  });
  test('expired hold reclaimed without worker',async()=>{
    const s=await slotAt(),b=(await book(s)).body.booking;
    await Booking.updateOne({_id:b.id},{$set:{expiresAt:new Date(Date.now()-1000)}});
    expect((await book(s,'bob')).status).toBe(201);
    expect((await Booking.findById(b.id)).status).toBe('EXPIRED');
  });
  test('expiration worker safely releases and is repeatable',async()=>{
    const s=await slotAt(),b=(await book(s)).body.booking;
    await Booking.updateOne({_id:b.id},{$set:{expiresAt:new Date(Date.now()-1000)}});
    expect(await expireBatch()).toBe(1);expect(await expireBatch()).toBe(0);
    expect((await Slot.findById(s._id)).activeBooking).toBeNull();
  });
  test('reschedule moves ownership atomically',async()=>{
    const s=await slotAt(),t=await slotAt(3),b=(await book(s)).body.booking;
    const r=await action(b.id,'reschedule','alice',{slotId:String(t._id)});
    expect(r.status).toBe(200);expect(r.body.slot).toBe(String(t._id));
    expect((await Slot.findById(s._id)).activeBooking).toBeNull();
    expect(String((await Slot.findById(t._id)).activeBooking)).toBe(b.id);
  });
  test('failed reschedule preserves original booking',async()=>{
    const s=await slotAt(),t=await slotAt(3),b=(await book(s)).body.booking;
    await book(t,'bob');
    expect((await action(b.id,'reschedule','alice',{slotId:String(t._id)})).status).toBe(409);
    expect(String((await Slot.findById(s._id)).activeBooking)).toBe(b.id);
  });
  test('confirmed booking cannot be completed before service starts',async()=>{
    const b=(await book(await slotAt())).body.booking;await action(b.id,'confirm');
    expect((await action(b.id,'complete','worker')).status).toBe(409);
  });
  test('outbox delivery failure retries and succeeds',async()=>{
    await book(await slotAt());
    expect(await dispatchBatch(async()=>{throw Error('demo fail');})).toBe(0);
    const failed=await Outbox.findOne({});expect(failed.attempts).toBe(1);expect(failed.sentAt).toBeNull();
    await Outbox.updateOne({_id:failed._id},{$set:{nextAttemptAt:new Date(Date.now()-1000)}});
    expect(await dispatchBatch(async()=>{})).toBe(1);expect(await dispatchBatch(async()=>{})).toBe(0);
  });
});

describe('Website API support',()=>{
  test('only admin can list inactive services',async()=>{
    const inactive=await Service.create({name:'Inactive demo service',description:'Unavailable service',pricePaise:100,active:false});
    try{
      expect((await request(app).get('/api/admin/services')).status).toBe(401);
      expect((await request(app).get('/api/admin/services').set('Authorization',token('alice'))).status).toBe(403);
      const result=await request(app).get('/api/admin/services').set('Authorization',token('admin'));
      expect(result.status).toBe(200);
      expect(result.body.items.some(s=>s._id===String(inactive._id)&&s.active===false)).toBe(true);
    }finally{await Service.deleteOne({_id:inactive._id})}
  });
  test('booking list and detail include authorized appointment display data',async()=>{
    const slot=await slotAt(),b=(await book(slot)).body.booking;
    const list=await request(app).get('/api/bookings').set('Authorization',token('alice'));
    expect(list.status).toBe(200);expect(list.body.items[0]).toMatchObject({id:b.id,serviceName:service.name,workerName:worker.name,customerName:alice.name,startsAt:slot.startsAt.toISOString(),endsAt:slot.endsAt.toISOString()});
    const detail=await request(app).get('/api/bookings/'+b.id).set('Authorization',token('alice'));
    expect(detail.body).toMatchObject(list.body.items[0]);
    expect(detail.body.idempotencyKey).toBeUndefined();
    expect(detail.body.passwordHash).toBeUndefined();
  });
});
