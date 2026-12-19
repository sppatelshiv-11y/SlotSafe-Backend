const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { User } = require('../models');
const { fail } = require('../errors');

// Bcrypt processes at most 72 bytes; do not allow silently truncated passwords.
function passwordAllowed(value) { return Buffer.byteLength(value,'utf8') <= 72; }
const publicUser = user => ({ id:String(user._id), name:user.name, email:user.email, role:user.role });
async function register({name,email,password}, role='customer', session) {
  if (!passwordAllowed(password)) fail(400,'PASSWORD_TOO_LONG','Password must be at most 72 UTF-8 bytes');
  const passwordHash = await bcrypt.hash(password, 12);
  const [user] = await User.create([{name,email,passwordHash,role}], session ? {session} : {});
  return user;
}
async function login({email,password}, cfg) {
  const user = await User.findOne({email,active:true}).select('+passwordHash');
  // Always perform a bcrypt comparison to reduce account-enumeration timing differences.
  const dummy = '$2b$12$LQv3c1yqBWVHxkd0LHAkCOYz6Ttx5sO0vEXZJGcMKhRMNgt8PQcm.';
  const valid = passwordAllowed(password) && await bcrypt.compare(password,user?.passwordHash || dummy);
  if (!user || !valid) fail(401,'INVALID_CREDENTIALS','Invalid email or password');
  return {
    token:jwt.sign({role:user.role},cfg.jwtSecret,{subject:String(user._id),algorithm:'HS256',expiresIn:'1h',issuer:'slotsafe',audience:'slotsafe-api'}),
    user:publicUser(user)
  };
}
module.exports = { register, login, publicUser, passwordAllowed };
