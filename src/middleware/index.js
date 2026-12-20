const jwt = require('jsonwebtoken');
const { z } = require('zod');
const { User } = require('../models');
const { fail } = require('../errors');

const objectId = z.string().regex(/^[a-fA-F0-9]{24}$/, 'Invalid object ID');
const page = z.object({
  page: z.coerce.number().int().min(1).max(10000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20)
});
const idParam = z.object({ id: objectId });
function validate(schema, source = 'body') {
  return (req,res,next) => {
    const result = schema.safeParse(req[source]);
    if (!result.success) return next(new (require('../errors').ApiError)(400,'VALIDATION_ERROR','Invalid request',result.error.flatten()));
    req.validated = { ...req.validated, [source]: result.data };
    next();
  };
}
function authenticate(cfg) {
  return async (req,res,next) => {
    const match = /^Bearer ([^ ]+)$/.exec(req.get('authorization') || '');
    if (!match) fail(401,'UNAUTHENTICATED','Bearer token required');
    let payload;
    try { payload = jwt.verify(match[1],cfg.jwtSecret,{algorithms:['HS256'],issuer:'slotsafe',audience:'slotsafe-api'}); }
    catch { fail(401,'UNAUTHENTICATED','Invalid or expired token'); }
    if (!objectId.safeParse(payload.sub).success) fail(401,'UNAUTHENTICATED','Invalid token');
    const user = await User.findOne({_id:payload.sub,active:true}).lean();
    if (!user) fail(401,'UNAUTHENTICATED','Account unavailable');
    req.user = user;
    next();
  };
}
function roles(...allowed) {
  return (req,res,next) => {
    if (!req.user || !allowed.includes(req.user.role)) fail(403,'FORBIDDEN','Role not permitted');
    next();
  };
}
function errorHandler(err,req,res,next) {
  if (res.headersSent) return next(err);
  let status = err.status && err.status >= 400 && err.status < 600 ? err.status : 500;
  let code = err.code && typeof err.code === 'string' ? err.code : 'INTERNAL_ERROR';
  let message = status < 500 ? err.message : 'Unexpected server error';
  if (err.code === 11000) { status=409; code='CONFLICT'; message='Resource already exists or conflicts with an existing booking'; }
  if (err.name === 'CastError' || err.name === 'ValidationError' || err.type === 'entity.parse.failed') {
    status=400; code='VALIDATION_ERROR'; message='Invalid request data';
  }
  if (err.type === 'entity.too.large') { status=413; code='PAYLOAD_TOO_LARGE'; message='Request too large'; }
  if (status >= 500) req.log?.error({errorName:err.name,errorCode:code},'Request failed');
  res.status(status).json({ error: { code, message, ...(err.details ? {details:err.details}:{}), requestId:req.id } });
}
module.exports = { validate, objectId, page, idParam, authenticate, roles, errorHandler };
