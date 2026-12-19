const mongoose=require('mongoose');
const request=require('supertest');
const {randomUUID}=require('crypto');
const {config}=require('../src/config');
const {connectDB}=require('../src/db');
const {createApp}=require('../src/app');
const {User,Service,Worker,Slot}=require('../src/models');
const {register,login}=require('../src/services/auth');

const testUri=process.env.TEST_MONGO_URI;
const dbName='slotsafe_onboarding_'+randomUUID().replace(/-/g,'');
const password='Test-password-123!';
let app,cfg,service,adminToken,customerToken;
const bearer=t=>'Bearer '+t;
const payload=()=>({name:'Applicant',email:randomUUID()+'@test.invalid',password,city:'Bhopal',services:[String(service._id)]});
const apply=(body)=>request(app).post('/api/auth/register-worker').send(body);
async function applicant(){
  const data=payload(),r=await apply(data);
  expect(r.status).toBe(201);
  const sign=await request(app).post('/api/auth/login').send({email:data.email,password});
  expect(sign.status).toBe(200);
  return {id:r.body.profile._id,user:r.body.user.id,email:data.email,token:sign.body.token};
}
const review=(a,decision,token=adminToken)=>request(app).patch('/api/admin/worker-applications/'+a.id).set('Authorization',bearer(token)).send({decision});
const profile=a=>request(app).get('/api/workers/me').set('Authorization',bearer(a.token));
const slotBody=()=>({service:String(service._id),startsAt:new Date(Math.ceil(Date.now()/3600000)*3600000+86400000).toISOString()});
const publish=a=>request(app).post('/api/slots').set('Authorization',bearer(a.token)).send(slotBody());
beforeAll(async()=>{
  if(!testUri)throw Error('TEST_MONGO_URI required; run Docker Compose test profile');
  cfg=config({JWT_SECRET:'worker-onboarding-test-secret-'.repeat(3),MONGO_URI:testUri,REDIS_URL:'redis://127.0.0.1:6379',CACHE_ENABLED:'false',
    CACHE_PREFIX:dbName,AUTH_RATE_LIMIT:'1000',LOG_LEVEL:'silent',HOLD_SECONDS:'300'});
  await connectDB(testUri,{dbName});app=createApp(cfg);
  await register({name:'Admin',email:'admin@test.invalid',password},'admin');
  await register({name:'Customer',email:'customer@test.invalid',password},'customer');
  adminToken=(await login({email:'admin@test.invalid',password},cfg)).token;
  customerToken=(await login({email:'customer@test.invalid',password},cfg)).token;
  service=await Service.create({name:'Plumbing',description:'Demo plumbing',pricePaise:29900});
});
afterAll(async()=>{
  if(app)app.locals.cache.close();
  if(mongoose.connection.readyState===1 && mongoose.connection.name===dbName)await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});

test('public registration rejects injected roles and approval metadata',async()=>{
  expect((await apply({...payload(),role:'admin'})).status).toBe(400);
  expect((await apply({...payload(),approvalStatus:'APPROVED'})).status).toBe(400);
  expect((await apply({...payload(),services:[String(new mongoose.Types.ObjectId())]})).status).toBe(400);
});
test('self-registration creates pending worker atomically and rejects duplicate email',async()=>{
  const body=payload(),r=await apply(body);
  expect(r.status).toBe(201);expect(r.body.user.role).toBe('worker');expect(r.body.profile.approvalStatus).toBe('PENDING');
  expect(r.body.user.passwordHash).toBeUndefined();
  expect((await apply(body)).status).toBe(409);
  expect(await User.countDocuments({email:body.email})).toBe(1);
  expect(await Worker.countDocuments({user:r.body.user.id})).toBe(1);
});
test('pending worker can see own status but cannot publish or appear in public directory',async()=>{
  const a=await applicant();
  expect((await profile(a)).body.approvalStatus).toBe('PENDING');
  const blocked=await publish(a);expect(blocked.status).toBe(403);expect(blocked.body.error.code).toBe('WORKER_NOT_APPROVED');
  const directory=await request(app).get('/api/workers');
  expect(directory.body.items.some(w=>w.user===a.user)).toBe(false);
  expect(await Slot.countDocuments({worker:a.user})).toBe(0);
});
test('review list is paginated and admin-only; applicants cannot approve themselves',async()=>{
  const a=await applicant();
  expect((await request(app).get('/api/admin/worker-applications')).status).toBe(401);
  expect((await request(app).get('/api/admin/worker-applications').set('Authorization',bearer(a.token))).status).toBe(403);
  expect((await review(a,'APPROVED',a.token)).status).toBe(403);
  expect((await review(a,'APPROVED',customerToken)).status).toBe(403);
  const list=await request(app).get('/api/admin/worker-applications?status=PENDING&limit=1&page=1').set('Authorization',bearer(adminToken));
  expect(list.status).toBe(200);expect(list.body.items).toHaveLength(1);expect(list.body.total).toBeGreaterThanOrEqual(1);
  expect(list.body.items[0].passwordHash).toBeUndefined();
});
test('admin approval unlocks publication and actual customer booking with existing JWT',async()=>{
  const a=await applicant();expect((await review(a,'APPROVED')).status).toBe(200);
  expect((await profile(a)).body.approvalStatus).toBe('APPROVED');
  const slot=await publish(a);expect(slot.status).toBe(201);
  const directory=await request(app).get('/api/workers');
  const publicWorker=directory.body.items.find(w=>w.user===a.user);
  expect(publicWorker).toBeDefined();expect(publicWorker.email).toBeUndefined();expect(publicWorker.reviewedBy).toBeUndefined();
  expect((await request(app).post('/api/bookings').set('Authorization',bearer(customerToken)).set('Idempotency-Key',randomUUID()).send({slotId:slot.body._id})).status).toBe(201);
  expect((await review(a,'REJECTED')).status).toBe(409);
});
test('rejected applicant stays blocked and cannot be discovered',async()=>{
  const a=await applicant();expect((await review(a,'REJECTED')).status).toBe(200);
  expect((await profile(a)).body.approvalStatus).toBe('REJECTED');
  expect((await publish(a)).status).toBe(403);
  const dir=await request(app).get('/api/workers');
  expect(dir.body.items.some(w=>w.user===a.user)).toBe(false);
});
test('two concurrent admin decisions have only one winner',async()=>{
  const a=await applicant();
  const results=await Promise.all([review(a,'APPROVED'),review(a,'REJECTED')]);
  expect(results.map(r=>r.status).sort()).toEqual([200,409]);
  expect(['APPROVED','REJECTED']).toContain((await profile(a)).body.approvalStatus);
});
test('pre-update worker without approval field remains approved and can publish',async()=>{
  const u=await register({name:'Legacy worker',email:'legacy@test.invalid',password},'worker');
  // Insert directly to simulate an existing MongoDB document created before the schema update.
  await Worker.collection.insertOne({user:u._id,city:'Bhopal',services:[service._id],createdAt:new Date(),updatedAt:new Date()});
  const a={token:(await login({email:u.email,password},cfg)).token,user:String(u._id)};
  expect((await profile(a)).body.approvalStatus).toBe('APPROVED');expect((await publish(a)).status).toBe(201);
  const dir=await request(app).get('/api/workers');
  expect(dir.body.items.some(w=>w.user===a.user)).toBe(true);
});

test('approved worker requests an extra service, cannot self approve; admin reviews; removal preserves existing booking',async()=>{
  const extra=await Service.create({name:'Extra electrical',description:'Electrical work',pricePaise:45000});
  const a=await applicant(),authz=bearer(a.token);
  const send=()=>request(app).post('/api/workers/me/service-requests').set('Authorization',authz).send({services:[String(extra._id)]});
  expect((await send()).status).toBe(403);
  expect((await review(a,'APPROVED')).status).toBe(200);
  const r=await send();expect(r.status).toBe(201);
  expect((await send()).status).toBe(409);
  const decide=token=>request(app).patch('/api/admin/service-requests/'+r.body._id).set('Authorization',bearer(token)).send({decision:'APPROVED'});
  expect((await decide(a.token)).status).toBe(403);
  expect((await decide(adminToken)).status).toBe(200);
  expect((await decide(adminToken)).status).toBe(409);
  expect((await profile(a)).body.services).toContain(String(extra._id));
  const slot=await request(app).post('/api/slots').set('Authorization',authz).send({...slotBody(),service:String(extra._id)});
  expect(slot.status).toBe(201);
  const booking=await request(app).post('/api/bookings').set('Authorization',bearer(customerToken)).set('Idempotency-Key',randomUUID()).send({slotId:slot.body._id});
  expect(booking.status).toBe(201);
  expect((await request(app).delete('/api/workers/me/services/'+extra._id).set('Authorization',authz)).status).toBe(200);
  expect((await Slot.findById(slot.body._id)).closed).toBe(true);
  expect((await request(app).get('/api/bookings/'+booking.body.booking.id).set('Authorization',bearer(customerToken))).body.status).toBe('HELD');
  expect((await request(app).post('/api/bookings').set('Authorization',bearer(customerToken)).set('Idempotency-Key',randomUUID()).send({slotId:slot.body._id})).status).toBe(409);
  expect((await request(app).delete('/api/workers/me/services/'+service._id).set('Authorization',authz)).status).toBe(409);
});
test('AI endpoint requires customer role and local fallback uses catalog without writes',async()=>{
  const a=await applicant();
  expect((await request(app).post('/api/ai/chat').send({message:'Plumbing'})).status).toBe(401);
  expect((await request(app).post('/api/ai/chat').set('Authorization',bearer(a.token)).send({message:'Plumbing'})).status).toBe(403);
  const r=await request(app).post('/api/ai/chat').set('Authorization',bearer(customerToken)).send({message:'Plumbing',consent:false});
  expect(r.status).toBe(200);expect(r.body.mode).toBe('keyword');
});
