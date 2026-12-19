const fs=require('fs'),path=require('path'),{spawnSync}=require('child_process');
let total=0;
for(const dir of ['src','scripts','tests']){
  for(const file of fs.readdirSync(dir,{recursive:true})){
    if(!file.endsWith('.js'))continue;
    const result=spawnSync(process.execPath,['--check',path.join(dir,file)],{stdio:'inherit'});
    if(result.status!==0)process.exit(result.status||1);total++;
  }
}
console.log('Syntax checked '+total+' JavaScript files');
