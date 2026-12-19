const Redis = require('ioredis');
function makeCache(cfg, logger) {
  const redis = new Redis(cfg.redisUrl, {
    lazyConnect:true, enableOfflineQueue:false, maxRetriesPerRequest:1,
    connectTimeout:1000, retryStrategy: n => Math.min(n*100, 2000)
  });
  redis.on('error', err => logger.debug({err:err.message},'Cache unavailable'));
  if (cfg.cacheEnabled) redis.connect().catch(()=>{});
  const key = suffix => cfg.cachePrefix + ':' + suffix;
  async function listServices(page, limit, load) {
    if (!cfg.cacheEnabled || redis.status !== 'ready') return { data:await load(), cache:'BYPASS' };
    let version, k;
    try {
      version = await redis.get(key('services-version')) || '0';
      k = key('services:' + version + ':' + page + ':' + limit);
      const cached = await redis.get(k);
      if (cached) return { data:JSON.parse(cached), cache:'HIT' };
    } catch { return {data:await load(),cache:'BYPASS'}; }
    const data = await load();
    try { await redis.set(k,JSON.stringify(data),'EX',cfg.cacheSeconds); } catch {}
    return {data,cache:'MISS'};
  }
  async function invalidateServices() {
    if (redis.status === 'ready') try { await redis.incr(key('services-version')); } catch {}
  }
  return { redis, listServices, invalidateServices, close:()=>redis.disconnect() };
}
module.exports = { makeCache };
