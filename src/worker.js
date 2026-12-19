const mongoose=require('mongoose');
const Redis=require('ioredis');
const {Queue,Worker}=require('bullmq');
const pino=require('pino');
const {config}=require('./config');
const {connectDB}=require('./db');
const {expireBatch}=require('./services/bookings');
const {dispatchBatch}=require('./services/outbox');

async function main(){
  const cfg=config(),logger=pino({level:cfg.logLevel});
  await connectDB(cfg.mongoUri);
  const redis=new Redis(cfg.redisUrl,{maxRetriesPerRequest:null});
  redis.on('error',err=>logger.warn({error:err.message},'Queue Redis error'));
  const queue=new Queue(cfg.queueName,{connection:redis});
  const worker=new Worker(cfg.queueName,async job=>{
    if(job.name==='expire') return expireBatch(100);
    if(job.name==='notify') return dispatchBatch(async event=>logger.info(event,'DEMO notification'),100);
    throw new Error('Unknown job');
  },{connection:redis,concurrency:2});
  worker.on('error',err=>logger.error({err},'Worker error'));
  worker.on('failed',(job,err)=>logger.warn({job:job?.id,err},'Job failed'));
  const opts={attempts:5,backoff:{type:'exponential',delay:1000},removeOnComplete:100,removeOnFail:500};
  await queue.upsertJobScheduler('reservation-expiry',{every:5000},{name:'expire',data:{},opts});
  await queue.upsertJobScheduler('outbox-dispatch',{every:5000},{name:'notify',data:{},opts});
  logger.info('Maintenance worker ready');
  let closing=false;
  async function close(){if(closing)return;closing=true;await worker.close();await queue.close();await redis.quit();await mongoose.disconnect();}
  process.on('SIGINT',()=>close().catch(()=>process.exit(1)));
  process.on('SIGTERM',()=>close().catch(()=>process.exit(1)));
}
main().catch(async err=>{console.error(err.message);await mongoose.disconnect().catch(()=>{});process.exit(1);});
