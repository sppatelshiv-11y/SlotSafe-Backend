export class RequestError extends Error {
  constructor(message,status,code){super(message);this.status=status;this.code=code;}
}
export async function request(path,{method='GET',body,token,key,signal}={}){
  const headers={'Accept':'application/json'};
  if(body!==undefined)headers['Content-Type']='application/json';
  if(token)headers.Authorization='Bearer '+token;
  if(key)headers['Idempotency-Key']=key;
  const res=await fetch('/api'+path,{method,headers,body:body===undefined?undefined:JSON.stringify(body),signal});
  const data=await res.json().catch(()=>({}));
  if(!res.ok)throw new RequestError(data.error?.message||('Request failed ('+res.status+')'),res.status,data.error?.code);
  return data;
}
export async function pageAll(path,options={}){
  const sep=path.includes('?')?'&':'?';
  let page=1,items=[],total=0;
  do{
    const result=await request(path+sep+'limit=100&page='+page,options);
    items.push(...result.items);total=result.total;page++;
    // Each server response already enforces a bounded page size.
    if(!result.items.length)break;
  }while(items.length<total&&page<=100);
  return items;
}
