const {chat,keywordRank,cosine,executeTool,profilePolicies,redact}=require('../src/services/assistant');
const {profileRisk}=require('../src/services/verification');
const cfg={holdSeconds:300};
const localHandlers=()=>({search_services:jest.fn(async()=>[{id:'507f1f77bcf86cd799439011',name:'AC Repair',pricePaise:50000}]),find_available_slots:jest.fn(async()=>[{slotId:'507f1f77bcf86cd799439012',serviceName:'AC Repair',pricePaise:50000}])});
test('screening labels unverified applicants, never declares fraud or auto approves',()=>{
  const normal=profileRisk({phone:'+919876543210'},'a@example.com');
  const flagged=profileRisk({phone:'+919876543210'},'a@mailinator.com',true);
  expect(normal.manualReviewRequired).toBe(true);expect(flagged.score).toBeGreaterThan(normal.score);expect(flagged.level).toBe('HIGH');
});
test('keyword retrieval and vector similarity',()=>{
  expect(keywordRank('cancellation',profilePolicies(cfg))[0].id).toBe('cancel');
  expect(cosine([1,0],[1,0])).toBeCloseTo(1);expect(cosine([1,0],[0,1])).toBe(0);
});
test('unconfigured provider clearly labels non-AI fallback',async()=>{
  const r=await chat({message:'AC repair'},cfg,{settings:{enabled:false},handlers:localHandlers()});
  expect(r.mode).toBe('keyword');expect(r.notice).toMatch(/not configured/);expect(r.cards).toEqual([]);
});
test('no consent prevents external AI calls',async()=>{
  const provider=jest.fn();
  const r=await chat({message:'AC repair',consent:false},cfg,{settings:{enabled:true},provider,handlers:localHandlers()});
  expect(r.mode).toBe('keyword');expect(provider).not.toHaveBeenCalled();
});
test('tool allowlist rejects writes and invalid tool arguments',async()=>{
  const h=localHandlers();
  expect(await executeTool('create_booking','{}',h)).toEqual({error:'Tool not allowed'});
  expect(await executeTool('find_available_slots','{"serviceId":"bad"}',h)).toEqual({error:'Invalid tool arguments'});
  expect(h.find_available_slots).not.toHaveBeenCalled();
});
test('mock OpenAI generates semantic retrieval and two real read-only tool results',async()=>{
  const h=localHandlers(),id='507f1f77bcf86cd799439011';
  const provider=jest.fn()
    .mockResolvedValueOnce({data:profilePolicies(cfg).map((_,index)=>({index,embedding:[1,index]}))})
    .mockResolvedValueOnce({data:[{index:0,embedding:[1,0]}]})
    .mockResolvedValueOnce({choices:[{message:{content:null,tool_calls:[{id:'call1',type:'function',function:{name:'search_services',arguments:'{"query":"AC repair"}'}}]}}]})
    .mockResolvedValueOnce({choices:[{message:{content:null,tool_calls:[{id:'call2',type:'function',function:{name:'find_available_slots',arguments:JSON.stringify({serviceId:id})}}]}}]})
    .mockResolvedValueOnce({choices:[{message:{content:'AC Repair has an available slot. Use the card to hold it.'}}]});
  const r=await chat({message:'Find AC repair',history:[],consent:true},cfg,{settings:{enabled:true,embedding:'test-embedding',chat:'test-chat'},provider,handlers:h});
  expect(r.mode).toBe('ai');expect(r.retrieval).toBe('semantic');expect(r.sources).toHaveLength(3);
  expect(h.search_services).toHaveBeenCalledTimes(1);expect(h.find_available_slots).toHaveBeenCalledWith({serviceId:id});
  expect(r.cards[0].slotId).toBe('507f1f77bcf86cd799439012');
});
test('redacts simple emails and phone-like numbers before sending a message',()=>{
  expect(redact('mail a@example.com or +919876543210')).not.toMatch(/example.com|9876543210/);
});

test('Gemini settings use separate secret and never fall back to OpenAI paid API automatically',()=>{
  const {settings}=require('../src/services/assistant');
  expect(settings({AI_PROVIDER:'gemini',AI_API_KEY:'other-key'}).enabled).toBe(false);
  const s=settings({AI_PROVIDER:'gemini',GEMINI_API_KEY:'test-key'});
  expect(s.enabled).toBe(true);expect(s.providerName).toBe('Gemini');expect(s.chat).toBe('gemini-3.1-flash-lite');
  expect(s.embedding).toBe('gemini-embedding-001');
});
test('Gemini compatibility transport sends single-input vectors and function definitions',async()=>{
  const {makeProvider,settings}=require('../src/services/assistant');
  const fetcher=jest.fn().mockResolvedValueOnce({ok:true,json:async()=>({data:[{embedding:[1,0]}]})})
    .mockResolvedValueOnce({ok:true,json:async()=>({data:[{embedding:[0,1]}]})})
    .mockResolvedValueOnce({ok:true,json:async()=>({choices:[{message:{content:'OK'}}]})});
  const provider=makeProvider(settings({AI_PROVIDER:'gemini',GEMINI_API_KEY:'test-key'}),fetcher);
  const vectors=await provider('embeddings',{model:'gemini-embedding-001',input:['one','two']});
  expect(vectors.data).toEqual([{index:0,embedding:[1,0]},{index:1,embedding:[0,1]}]);
  await provider('chat/completions',{model:'gemini-3.1-flash-lite',messages:[],tools:[{type:'function'}],max_completion_tokens:500});
  expect(fetcher.mock.calls[0][0]).toBe('https://generativelanguage.googleapis.com/v1beta/openai/embeddings');
  expect(JSON.parse(fetcher.mock.calls[0][1].body).input).toBe('one');
  const body=JSON.parse(fetcher.mock.calls[2][1].body);
  expect(body.tools).toEqual([{type:'function'}]);expect(body.reasoning_effort).toBe('minimal');expect(body.max_tokens).toBe(1024);
});
test('Gemini blocks identified contact details before sending any external request',async()=>{
  const {settings}=require('../src/services/assistant');
  const provider=jest.fn();
  const r=await chat({message:'Email a@example.com',consent:true},cfg,{settings:settings({AI_PROVIDER:'gemini',GEMINI_API_KEY:'test-key'}),provider,handlers:localHandlers()});
  expect(r.mode).toBe('keyword');expect(r.notice).toMatch(/Contact details/);expect(provider).not.toHaveBeenCalled();
});
test('Gemini semantic retrieval, real tool result and thought signature round trip using mocked fetch',async()=>{
  const {settings,makeProvider}=require('../src/services/assistant');
  const s=settings({AI_PROVIDER:'gemini',GEMINI_API_KEY:'test-key',GEMINI_EMBEDDING_MODEL:'gemini-test-embed'}),h=localHandlers();
  const ok=body=>({ok:true,json:async()=>body});
  const tool={id:'gemini-call-1',type:'function',function:{name:'search_services',arguments:'{"query":"AC repair"}'},extra_content:{google:{thought_signature:'opaque-provider-value'}}};
  const fetcher=jest.fn();
  for(let i=0;i<7;i++)fetcher.mockResolvedValueOnce(ok({data:[{embedding:[1,i]}]}));
  fetcher.mockResolvedValueOnce(ok({choices:[{message:{content:null,tool_calls:[tool]}}]}));
  fetcher.mockResolvedValueOnce(ok({choices:[{message:{content:'AC Repair is available in the catalog.'}}]}));
  const r=await chat({message:'Find AC repair',consent:true},cfg,{settings:s,provider:makeProvider(s,fetcher),handlers:h});
  expect(r.mode).toBe('ai');expect(r.provider).toBe('Gemini');expect(r.retrieval).toBe('semantic');
  const finalBody=JSON.parse(fetcher.mock.calls[8][1].body);
  expect(finalBody.messages.find(m=>m.tool_calls).tool_calls[0]).toEqual(tool);
  expect(finalBody.messages.some(m=>m.role==='tool'&&m.tool_call_id===tool.id)).toBe(true);
});
