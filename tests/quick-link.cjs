'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {once}=require('node:events');
const http=require('node:http');
const {createRelay}=require('../remote-server.cjs');
const host='game.test',origin='https://'+host,room='123456',humanCode='012345678901';
const local='127.0.0.1',cookie='encounter_trial=sample';
const makeCall=(name,args)=>({name:'encounter_'+name,arguments:args});

async function start(t,legacyPort){
 const server=createRelay({host,origin,legacyPort,authorize:async c=>c===cookie,mode:'free',
  pollMs:180,offerMs:600,callMs:1800});
 server.listen(0,local);await once(server,'listening');
 t.after(()=>{server.close();server.closeAllConnections()});
 const {port}=server.address();
 const send=(path,auth,data={},status=200,extra={},method='POST')=>new Promise((resolve,reject)=>{
  const headers={Host:host,'Content-Type':'application/json',...extra};
  if(!['/claim','/guide.md','/mcp','/events'].includes(path)&&!Object.hasOwn(extra,'Origin'))headers.Origin=origin;
  if(headers.Origin===null)delete headers.Origin;
  if(auth)headers.Authorization='Bearer '+auth;
  const req=http.request({host:local,port,path,method,headers,agent:false},res=>{
   let text='';res.setEncoding('utf8');res.on('data',s=>text+=s);
   res.on('error',reject);res.on('end',()=>{
    try{
     if(status!==null)assert.equal(res.statusCode,status,path);
     assert.equal(res.headers['cache-control'],'no-store');
     assert.equal(res.headers['access-control-allow-origin'],undefined);
     assert.equal(res.headers['x-content-type-options'],'nosniff');
     if(method==='HEAD'&&res.statusCode===200)return resolve({bytes:+res.headers['content-length'],text});
     if(path==='/guide.md'&&res.statusCode===200){
      assert.match(res.headers['content-type'],/^text\/markdown; charset=utf-8$/i);
      return resolve(text)
     }
     const body=text?JSON.parse(text):null;
     resolve(status===null?{status:res.statusCode,body}:body)
    }catch(e){reject(e)}
   })
  });
  req.on('error',reject);req.setTimeout(3000,()=>req.destroy(Error('timeout '+path)));
  req.end(method==='POST'?JSON.stringify(data):undefined)
 });
 const pair=()=>send('/pair',null,{},200,{Cookie:cookie});
 const offer=async(a,data={room,humanCode})=>{
  const result=await send('/offer',a.host,data);
  assert.deepEqual(result,{ok:true,invite:result.invite,expiresIn:600});
  assert.match(result.invite,/^[\w-]{22}$/);
  return result.invite
 };
 const claim=(invite,status)=>send('/claim',null,{invite},status);
 const rpc=(auth,method='ping',params={},id=1,status=200)=>send('/mcp',auth,{jsonrpc:'2.0',method,params,id},status);
 const call=async(auth,name,args={},id=1)=>{
  const x=await rpc(auth,'tools/call',makeCall(name,args),id);
  assert.equal(x.id,id);
  const result=JSON.parse(x.result.content[0].text);
  assert.equal(x.result.isError,!result.ok);
  return result
 };
 const poll=(a,visible=true)=>send('/poll',a.host,{visible});
 const run=async(a,auth,name,args,result,id=1)=>{
  const ask=poll(a),pending=call(auth,name,args,id);
  const packet=await ask;
  assert.deepEqual(packet,{id:packet.id,name:'encounter_'+name,args,...(auth===a.token?{}:{room})});
  await send('/result',a.host,{id:packet.id,result});
  assert.deepEqual(await pending,result)
 };
 return {port,server,send,pair,offer,claim,rpc,call,poll,run}
}

test('公开指南与邀请接口核对来源、授权角色和参数',async t=>{
 const {send,pair,offer,claim}=await start(t);
 for(const path of ['/guide.md','/guide.html'])assert.deepEqual(await send(path,null,{},200,{},'HEAD'),{bytes:readFileSync(require.resolve('..'+path)).length,text:''});
 const guide=await send('/guide.md',null,{},200,{},'GET');
 assert.equal(guide,readFileSync(require.resolve('../guide.md'),'utf8'));
 await send('/guide.md',null,{},403,{Host:'other.test'},'GET');
 await send('/guide.md',null,{},403,{Origin:'https://else.test'},'GET');
 await send('/guide.md',null,{},405);
 await send('/claim',null,{},405,{},'GET');
 await send('/claim?invite=sample',null,{},404);
 await send('/pair',null,{},401);
 const a=await pair();
 for(const path of ['/offer','/cancel-offer']){
  for(const auth of [null,a.token,a.wake,a.assistant])await send(path,auth,{room},401);
  for(const headers of [{Host:'other.test'},{Origin:null},{Origin:'https://else.test'}])
   await send(path,a.host,{room},403,headers)
 }
 for(const data of [{},{room:123456},{room:'000000'},{room:'12345'},{room,humanCode:123456789012},
   {room,humanCode:''},{room,humanCode:'0123456789012'},{room,token:'sample'}])await send('/offer',a.host,data,400);
 const invite=await offer(a);
 await send('/claim',null,{invite},403,{Origin:'https://else.test'});
 await send('/claim',null,{invite},403,{Host:'other.test'});
 await send('/claim',null,{invite},415,{'Content-Type':'text/plain'});
 await send('/claim',null,{invite:'x'.repeat(1024)},413);
 for(const data of [{},{invite:1},{invite:'*'.repeat(22)},{invite,room}])await send('/claim',null,data,400);
 await send('/cancel-offer',a.host,{room},400);
 const {token}=await claim(invite);
 for(const path of ['/offer','/cancel-offer','/poll','/events','/status','/revoke','/bell','/result'])
  await send(path,token,{},401)
});

test('后台一次领取，只保留最近一张邀请，同房再次领取替换临时授权',async t=>{
 const {send,pair,offer,claim,rpc,poll,call}=await start(t);
 const a=await pair(),b=await pair(),first=await offer(a),other=await offer(b,{room:'654321'});
 const current=await offer(a);
 assert.deepEqual(await send('/status',a.host,{invitation:true}),{ok:true,invitation:'waiting'});
 assert.notEqual(current,first);await claim(first,410);
 await poll(a,false);
 const both=await Promise.all([claim(current,null),claim(current,null)]);
 assert.deepEqual(both.map(r=>r.status).sort(),[200,410]);
 const good=both.find(r=>r.status===200).body;
 assert.deepEqual(good,{ok:true,room,humanCode,token:good.token});
 assert.deepEqual(await send('/status',a.host,{invitation:true}),{ok:true,invitation:'claimed'});
 assert.match(good.token,/^[\w-]{43}$/);
 assert.ok(![...Object.values(a),...Object.values(b)].includes(good.token));
 assert.match((await call(good.token,'look')).说明,/前台/);
 const next=await offer(a,{room});
 await rpc(good.token);
 const replacement=await claim(next);
 assert.deepEqual(replacement,{ok:true,room,token:replacement.token});
 assert.notEqual(replacement.token,good.token);
 await rpc(good.token,'ping',{},1,401);
 const pending=await offer(a);
 await send('/cancel-offer',a.host);
 await claim(pending,410);
 await rpc(replacement.token,'ping',{},1,401);
 await rpc(a.token);
 assert.equal((await claim(other)).room,'654321')
});

test('临时工具仅看、操作、等待，原客户端仍可查号和换座',async t=>{
 const {send,pair,offer,claim,rpc,call,poll,run}=await start(t);
 const a=await pair(),{token}=await claim(await offer(a,{room}));
 const init=await rpc(token,'initialize',{protocolVersion:'2025-06-18'});
 assert.doesNotMatch(init.result.instructions,/encounter_join/);
 const {tools}=(await rpc(token,'tools/list')).result;
 assert.deepEqual(tools.map(x=>x.name),['encounter_look','encounter_act','encounter_wait']);
 assert.doesNotMatch(JSON.stringify(tools),/查号/);
 assert.equal((await rpc(a.token,'tools/list')).result.tools.length,5);
 const empty=poll(a);
 for(const [name,args] of [['join',{room}],['join',{room:'000000'}],['join',{create:true}],['create',{}],['leave',{}],
   ['act',{steps:[' 查号 ']}],['act',{steps:['看','查号']}],['act',{steps:['{"cmd":"查号"}']}],
   ['act',{steps:['点 创建小屋']}],['act',{steps:['加入小屋']}],['act',{steps:['点 退出小屋']}]])
  assert.equal((await call(token,name,args)).ok,false);
 assert.deepEqual(await empty,{});
 await run(a,token,'look',{},{ok:true,地点:'灯火草甸'});
 await run(a,token,'act',{steps:['走到 540 430','看']},{ok:true,眼前:'花海'});
 await run(a,token,'wait',{ms:0},{ok:true,动静:['搭档回来']});
 const help=call(token,'act',{steps:['帮助']}),packet=await poll(a);
 await send('/result',a.host,{id:packet.id,result:{ok:true,指令:'看、说。单独用「查号」查看本局门牌和人类码。'}});
 assert.equal((await help).指令,'看、说');
 await run(a,a.token,'act',{steps:['查号']},{ok:true,门牌:room,人类码:humanCode});
 const pending=await offer(a);
 await run(a,a.token,'leave',{},{ok:true});
 await claim(pending,410);await rpc(token,'ping',{},1,401);
 await run(a,a.token,'join',{room,keep:true},{ok:true})
});

test('原客户端与临时授权的相同请求号、回执、取消互相独立',async t=>{
 const {send,pair,offer,claim,rpc,call,poll,run}=await start(t);
 const a=await pair(),{token}=await claim(await offer(a));
 const args={steps:['说 好呀']},original={ok:true,标记:1},quick={ok:true,标记:2};
 await run(a,a.token,'act',args,original);
 await run(a,token,'act',args,quick);
 assert.deepEqual(await call(token,'act',args),quick);
 await rpc(token,'initialize',{protocolVersion:'2025-06-18'});
 assert.deepEqual(await call(a.token,'act',args),original);
 const job=call(a.token,'look',{},7);
 await rpc(a.token);
 await send('/mcp',token,{jsonrpc:'2.0',method:'notifications/cancelled',params:{requestId:7}},202);
 const packet=await poll(a);
 assert.equal(packet.name,'encounter_look');
 await send('/result',a.host,{id:packet.id,result:original});
 assert.deepEqual(await job,original);
 const inFlight=call(token,'act',args),busy=await poll(a);
 await send('/cancel-offer',a.host);
 assert.equal((await inFlight).ok,false);
 await send('/result',a.host,{id:busy.id,result:quick},409);
 assert.deepEqual(await call(a.token,'act',args),original);
 const again=await claim(await offer(a));
 await run(a,again.token,'act',args,{ok:true,标记:3})
});

test('十分钟邀请有效期、配对超时、换房和断开各自清理授权',async t=>{
 let now=Date.now();t.mock.method(Date,'now',()=>now);
 const {send,pair,offer,claim,rpc}=await start(t);
 const a=await pair(),first=await offer(a);
 now+=599999;const {token}=await claim(first);
 const next=await offer(a);
 now+=600000;await claim(next,410);
 await rpc(token);
 now+=2;await rpc(token,'ping',{},1,401);await rpc(a.token,'ping',{},1,401);
 const b=await pair(),other=await claim(await offer(b)),moved=await offer(b,{room:'654321'});
 await rpc(other.token,'ping',{},1,401);
 const current=await claim(moved),pending=await offer(b,{room:'654321'});
 await send('/revoke',b.host);
 await claim(pending,410);await rpc(current.token,'ping',{},1,401)
});

test('跨中继接续配对、已发邀请和临时授权',async t=>{
 const old=await start(t),a=await old.pair(),invite=await old.offer(a);
 const next=await start(t,old.port),{token}=await next.claim(invite);
 await next.claim(invite,410);
 await next.run(a,token,'look',{},{ok:true,位置:'草甸'});
 const pending=await next.offer(a);
 await next.send('/cancel-offer',a.host);
 await next.claim(pending,410);await next.rpc(token,'ping',{},1,401);
 await next.rpc(a.token);
 const b=await next.pair();
 await next.rpc((await next.claim(await next.offer(b))).token)
});

test('旧入口只接收 invite，新请求仍带回 guide，并保留二次领取的过期状态',async t=>{
 const seen=[],legacy=http.createServer(async(req,res)=>{
  let text='';for await(const piece of req)text+=piece;
  const value=JSON.parse(text);
  seen.push(value);
  const ok=seen.length===1;
  res.writeHead(Object.keys(value).length!==1?400:ok?200:410,{
   'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'
  });
  res.end(JSON.stringify(ok?{ok:true,token:'demo',room,humanCode}:{error:'expired'}))
 });
 legacy.listen(0,local);await once(legacy,'listening');
 t.after(()=>{legacy.close();legacy.closeAllConnections()});
 const {send}=await start(t,legacy.address().port),invite='a'.repeat(22);
 const result=await send('/claim',null,{invite,guide:true});
 assert.equal(result.guide.method,'POST');assert.equal(result.humanCode,humanCode);
 assert.equal(result.token,'demo');assert.equal(result.room,room);
 await send('/claim',null,{invite,guide:true},410);
 assert.deepEqual(seen,[{invite},{invite}])
});

test('请求体尚未送完时到期或撤销，接收完再核对权限',async t=>{
 let now=Date.now();t.mock.method(Date,'now',()=>now);
 const {port,server,pair,offer,claim,send}=await start(t);
 const a=await pair();
 async function delayed(path,token,body,during,status){
  const headers={Host:host,'Content-Type':'application/json'};
  if(token)headers.Authorization='Bearer '+token;
  const arrived=once(server,'request');
  const req=http.request({host:local,port,path,headers,method:'POST',agent:false});
  const reply=once(req,'response');
  req.write('{');await arrived;
  await during();
  req.end(JSON.stringify(body).slice(1));
  const [res]=await reply;res.resume();
  assert.equal(res.statusCode,status)
 }
 await delayed('/claim',null,{invite:await offer(a)},()=>{now+=600000},410);
 const {token}=await claim(await offer(a));
 await delayed('/mcp',token,{jsonrpc:'2.0',id:1,method:'ping'},()=>send('/cancel-offer',a.host),401)
});

test('图文页和四张配图可直接阅读，只开放指定文档',async t=>{
 const {port}=await start(t);
 const read=path=>new Promise((resolve,reject)=>{
  http.get({host:local,port,path,headers:{Host:host}},r=>{
   const chunks=[];
   r.on('data',chunk=>chunks.push(chunk));
   r.on('error',reject);r.on('end',()=>resolve({data:Buffer.concat(chunks),headers:r.headers,code:r.statusCode}))
  }).on('error',reject)
 });
 const doc=await read('/guide.html');
 assert.equal(doc.code,200);assert.match(doc.headers['content-type'],/text\/html/);
 assert.deepEqual(doc.data,readFileSync(require.resolve('../guide.html')));
 const files=[...doc.data.toString().matchAll(/<img src="(guide\/[^"]+)"/g)].map(m=>m[1]);
 assert.equal(files.length,4);
 for(const file of files){
  const item=await read('/'+file);assert.equal(item.code,200);
  assert.match(item.headers['content-type'],/^image\/(?:jpeg|png)$/);
  assert.deepEqual(item.data,readFileSync(require.resolve('../'+file)))
 }
 assert.equal((await read('/remote-server.cjs')).code,404)
});

test('一键领取返回接入指南，原蓝方可在等候结束后读留言并回话',async t=>{
 const {pair,offer,run,send}=await start(t);
 const a=await pair(),invite=await offer(a);
 const {token,guide,humanCode:code}=await send('/claim',null,{invite,guide:true});
 assert.equal(code,humanCode);
 assert.equal(guide.method,'POST');
 assert.equal(guide.example.params.name,'encounter_look');
 assert.match(guide.use,/搭档消息/);
 assert.ok(!JSON.stringify(guide).includes(token));
 await run(a,token,'wait',{ms:20000},{ok:true,动静:[]},1);
 await run(a,token,'look',{},{ok:true,搭档消息:[{编号:1,正文:'听得到吗？'}]},2);
 await run(a,token,'act',{steps:['说 听到啦']},{ok:true,步骤:[{成功:true}]},3);
 await send('/claim',null,{invite,guide:true},410)
});

test('继续同游卡和两份指南使用同一句续话提示',()=>{
 const read=n=>readFileSync(require.resolve('../'+n),'utf8');
 const text=read('继续同游.html').match(/<blockquote id="message">([^<]+)<\/blockquote>/)[1];
 assert.match(text,/encounter_look.*搭档消息.*编号.*encounter_act/);
 for(const file of ['README.md','guide.html'])assert.ok(read(file).includes(text))
});
