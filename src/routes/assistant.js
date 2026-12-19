const {z}=require('zod');
const {rateLimit}=require('express-rate-limit');
const {validate}=require('../middleware');
const {fail}=require('../errors');
const {chat,settings}=require('../services/assistant');
const schema=z.object({
  message:z.string().trim().min(2).max(600),
  history:z.array(z.object({role:z.enum(['user','assistant']),content:z.string().max(1000)}).strict()).max(6).default([]),
  consent:z.boolean().default(false)
}).strict();
function mountAssistant(api,cfg,cache,{protect,customer}){
  const limiter=rateLimit({windowMs:60000,limit:15,standardHeaders:'draft-7',legacyHeaders:false});
  api.get('/ai/status',protect,customer,(req,res)=>res.json({configured:settings().enabled,provider:settings().providerName,tools:['search_services','find_available_slots'],bookingRequiresConfirmation:true}));
  api.post('/ai/chat',protect,customer,limiter,validate(schema),async(req,res)=>{
    if(settings().enabled&&req.validated.body.consent){
      // Protect external API quota across replicas. Fail closed if shared counter fails.
      let counts;
      try{
        counts=await cache.redis.eval("local n=redis.call('INCR',KEYS[1]); if n==1 then redis.call('EXPIRE',KEYS[1],60) end; local g=redis.call('INCR',KEYS[2]); if g==1 then redis.call('EXPIRE',KEYS[2],60) end; return {n,g}",2,cfg.cachePrefix+':ai:user:'+req.user._id,cfg.cachePrefix+':ai:global');
      }catch{fail(503,'AI_LIMIT_UNAVAILABLE','AI temporarily unavailable');}
      if(counts[0]>6||counts[1]>30)fail(429,'AI_RATE_LIMIT','AI request limit reached. Try again in a minute.');
    }
    res.json(await chat(req.validated.body,cfg));
  });
}
module.exports={mountAssistant};
