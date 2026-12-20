const express=require('express');
const helmet=require('helmet');
const cors=require('cors');
const pino=require('pino');
const pinoHttp=require('pino-http');
const {randomUUID}=require('crypto');
const mongoose=require('mongoose');
const swaggerUi=require('swagger-ui-express');
const YAML=require('yaml');
const fs=require('fs');
const path=require('path');
const {routes}=require('./routes');
const {makeCache}=require('./services/cache');
const {errorHandler}=require('./middleware');
const {capabilities}=require('./services/providers');

function createApp(cfg, suppliedCache) {
  const app=express();
  const logger=pino({level:cfg.logLevel,redact:['req.headers.authorization','req.headers.cookie','res.headers.set-cookie']});
  const cache=suppliedCache||makeCache(cfg,logger);
  app.locals.cache=cache;
  app.locals.logger=logger;
  app.disable('x-powered-by'); app.set('trust proxy',cfg.trustProxy);
  app.use(pinoHttp({logger,genReqId:(req,res)=>{const id=randomUUID();res.setHeader('X-Request-ID',id);return id;}}));
  // Swagger UI requires inline style/script assets; keep CSP enabled for API responses.
  const webHelmet=helmet(capabilities(cfg).payment?{contentSecurityPolicy:{directives:{
    scriptSrc:["'self'","https://checkout.razorpay.com"],
    frameSrc:["'self'","https://api.razorpay.com","https://checkout.razorpay.com"],
    connectSrc:["'self'","https://api.razorpay.com","https://checkout.razorpay.com"]
  }}}:{});
  const docsHelmet=helmet({contentSecurityPolicy:false});
  app.use((req,res,next)=>req.path.startsWith('/docs')?docsHelmet(req,res,next):webHelmet(req,res,next));
  if(cfg.corsOrigins.length) app.use(cors({origin:cfg.corsOrigins,exposedHeaders:['X-Cache','X-Request-ID']}));
  app.use(express.json({limit:'32kb'}));
  // Production serves the compiled React app and API from the same origin.
  const clientDir=path.join(__dirname,'../frontend/dist');
  const clientIndex=path.join(clientDir,'index.html');
  app.use(express.static(clientDir,{index:false}));
  app.get('/',(req,res)=>{
    if(fs.existsSync(clientIndex)) return res.set('Cache-Control','no-cache').sendFile(clientIndex);
    res.json({name:'SlotSafe',version:'1.0.0',docs:'/docs',health:'/api/health'});
  });
  app.get('/api/health',(req,res)=>res.json({status:'ok'}));
  app.get('/api/ready',async(req,res)=>{
    const db=mongoose.connection.readyState===1;
    const redis=cache.redis?.status==='ready';
    res.status(db?200:503).json({status:db?'ready':'unavailable',database:db?'connected':'disconnected',cache:redis?'connected':'degraded'});
  });
  const spec=YAML.parse(fs.readFileSync(path.join(__dirname,'../docs/openapi.yaml'),'utf8'));
  app.get('/openapi.json',(req,res)=>res.json(spec));
  app.use('/docs',swaggerUi.serve,swaggerUi.setup(spec,{customSiteTitle:'SlotSafe API',swaggerOptions:{persistAuthorization:false}}));
  app.use('/api',(req,res,next)=>{res.set('Cache-Control','no-store');next();},routes(cfg,cache));
  app.use((req,res)=>res.status(404).json({error:{code:'NOT_FOUND',message:'Route not found',requestId:req.id}}));
  app.use(errorHandler);
  return app;
}
module.exports={createApp};
