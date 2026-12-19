const mongoose=require('mongoose');
const {config}=require('../src/config');
const {connectDB}=require('../src/db');
const {User,Worker,Service,Slot}=require('../src/models');
const {register}=require('../src/services/auth');
async function main(){
  const cfg=config();
  if(cfg.environment==='production') throw new Error('Demo seed disabled in production');
  const password=process.env.DEMO_PASSWORD;
  if(!password||password.startsWith('REPLACE_')||password.length<12)throw new Error('Set DEMO_PASSWORD in .env via node scripts/setup-env.js');
  await connectDB(cfg.mongoUri);
  const ensure=async(name,email,role)=>{
    const existing=await User.findOne({email});
    if(existing){
      if(existing.role!==role)throw new Error('Seed account role mismatch: '+email);
      return existing;
    }
    return register({name,email,password},role);
  };
  await ensure('Demo Admin','admin@slotsafe.test','admin');
  const worker=await ensure('Demo Technician','worker@slotsafe.test','worker');
  await ensure('Demo Customer','customer@slotsafe.test','customer');
  const service=await Service.findOneAndUpdate({name:'AC Repair'},{$setOnInsert:{name:'AC Repair',description:'Demo air conditioner service',pricePaise:49900,active:true}},{upsert:true,new:true});
  await Worker.findOneAndUpdate({user:worker._id},{$setOnInsert:{user:worker._id,city:'Bhopal'},$addToSet:{services:service._id}},{upsert:true,new:true});
  const base=Math.ceil((Date.now()+3600000)/3600000)*3600000;
  for(let i=0;i<5;i++){
    const startsAt=new Date(base+i*3600000);
    await Slot.findOneAndUpdate({worker:worker._id,startsAt},{$setOnInsert:{worker:worker._id,service:service._id,startsAt,endsAt:new Date(startsAt.getTime()+3600000),activeBooking:null}},{upsert:true});
  }
  console.log('Demo accounts: admin@slotsafe.test, worker@slotsafe.test, customer@slotsafe.test.');
  console.log('Use DEMO_PASSWORD in your local .env. Existing passwords are never reset.');
  console.log('Seeded AC Repair and 5 future time slots.');
}
main().catch(e=>{console.error(e.message);process.exitCode=1;}).finally(()=>mongoose.disconnect());
