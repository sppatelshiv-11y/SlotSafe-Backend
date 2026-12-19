const mongoose = require('mongoose');
const models = require('./models');

async function connectDB(uri, options = {}) {
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 10000, ...options });
  const hello = await mongoose.connection.db.admin().command({ hello: 1 });
  if (!hello.setName && hello.msg !== 'isdbgrid') {
    await mongoose.disconnect();
    throw new Error('MongoDB must be a replica set or sharded cluster.');
  }
  // Build unique indexes before accepting traffic; constraints are part of correctness.
  await Promise.all(Object.values(models).map(m => m.init()));
}
async function tx(fn) {
  const session = await mongoose.startSession();
  try {
    return await session.withTransaction(() => fn(session), {
      readPreference: 'primary', readConcern: { level: 'snapshot' },
      writeConcern: { w: 'majority' }
    });
  } finally { await session.endSession(); }
}
module.exports = { connectDB, tx };
