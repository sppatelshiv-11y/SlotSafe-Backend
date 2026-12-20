require('dotenv').config();

function config(env = process.env) {
  const integer = (key, fallback, min, max) => {
    const value = Number(env[key] || fallback);
    if (!Number.isInteger(value) || value < min || value > max) throw new Error('Invalid ' + key);
    return value;
  };
  const jwtSecret = env.JWT_SECRET;
  if (!jwtSecret || jwtSecret.length < 32 || jwtSecret.startsWith('REPLACE_')) throw new Error('JWT_SECRET must contain at least 32 characters.');
  if (!env.MONGO_URI) throw new Error('MONGO_URI is required.');
  return {
    port: integer('PORT', 5000, 1, 65535),
    mongoUri: env.MONGO_URI,
    redisUrl: env.REDIS_URL || 'redis://localhost:6379',
    jwtSecret,
    holdSeconds: integer('HOLD_SECONDS', 300, 1, 3600),
    cacheSeconds: integer('CACHE_SECONDS', 60, 1, 600),
    cachePrefix: env.CACHE_PREFIX || 'slotsafe',
    cacheEnabled: env.CACHE_ENABLED !== 'false',
    queueName: env.QUEUE_NAME || 'slotsafe-maintenance',
    corsOrigins: (env.CORS_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean),
    trustProxy: env.TRUST_PROXY === '1' ? 1 : false,
    authLimit: integer('AUTH_RATE_LIMIT', 30, 1, 100000),
    logLevel: env.LOG_LEVEL || 'info',
    environment: env.NODE_ENV || 'development',
    integrations:{
      resendKey:env.RESEND_API_KEY||'', emailFrom:env.EMAIL_FROM||'',
      twilioKey:env.TWILIO_API_KEY||'',twilioSecret:env.TWILIO_API_SECRET||'',twilioService:env.TWILIO_VERIFY_SERVICE_SID||'',
      razorpayKey:env.RAZORPAY_KEY_ID||'',razorpaySecret:env.RAZORPAY_KEY_SECRET||'',
      notifications:env.EMAIL_NOTIFICATIONS==='true',
      requireWorkerVerification:env.REQUIRE_WORKER_VERIFICATION==='true',
      inlineMaintenance:env.INLINE_MAINTENANCE==='true'
    }
  };
}
module.exports = { config };
