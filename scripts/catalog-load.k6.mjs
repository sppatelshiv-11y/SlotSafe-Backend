// Run only against your own LOCAL instance; no load is sent to a public deployment.
import http from 'k6/http';
import { check, sleep } from 'k6';
export const options={vus:10,duration:'30s',thresholds:{http_req_failed:['rate<0.01'],checks:['rate>0.99']}};
const base='http://127.0.0.1:5000';
export default function(){
 const r=http.get(base+'/api/services?page=1&limit=20');
 check(r,{'HTTP 200':res=>res.status===200,'catalog response has items':res=>{try{return Array.isArray(res.json('items'))}catch{return false;}}});
 sleep(0.2);
}
