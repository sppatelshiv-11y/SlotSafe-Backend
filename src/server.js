const mongoose=require('mongoose');
const {config}=require('./config');
const {connectDB}=require('./db');
const {createApp}=require('./app');
const {inlineMaintenance}=require('./services/maintenance');
async function main(){
  const cfg=config();
  await connectDB(cfg.mongoUri);
  const app=createApp(cfg);
  const stopMaintenance=cfg.integrations.inlineMaintenance?inlineMaintenance(cfg,app.locals.logger):async()=>{};
  const server=app.listen(cfg.port,()=>app.locals.logger.info({port:cfg.port},'SlotSafe API ready'));
  let closing=false;
  const shutdown=()=>{
    if(closing)return; closing=true;
    const timer=setTimeout(()=>process.exit(1),10000);timer.unref();
    server.close(async()=>{await stopMaintenance();app.locals.cache.close();await mongoose.disconnect();clearTimeout(timer);});
  };
  process.on('SIGTERM',shutdown);process.on('SIGINT',shutdown);
}
main().catch(async err=>{console.error(err.message);await mongoose.disconnect().catch(()=>{});process.exit(1);});
