const fs=require('fs');
const {randomBytes}=require('crypto');
if(fs.existsSync('.env')) {console.log('.env already exists; not overwritten.');process.exit(0);}
const env=fs.readFileSync('.env.example','utf8')
  .replace('REPLACE_WITH_RANDOM_64_CHARACTER_SECRET',randomBytes(32).toString('hex'))
  .replace('REPLACE_WITH_RANDOM_PASSWORD','Demo-'+randomBytes(12).toString('hex')+'!');
fs.writeFileSync('.env',env,{mode:0o600,flag:'wx'});
console.log('Created .env with random credentials. Keep this file private.');
