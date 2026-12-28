#!/usr/bin/env node
'use strict';
// 仅转交本页配对的文字游戏动作。页面、MCP 工具和事件读取各用独立的临时凭证。
const http=require('node:http');
const {randomBytes,createHash}=require('node:crypto');
const domain='consult.azhi-xinxin.cn',site='https://'+domain;
function port(name,fallback){
 const value=process.env[name]??fallback;
 if(value===undefined)return;
 if(!/^[1-9]\d{0,4}$/.test(value)||Number(value)>65535)throw Error(name+' 需为 1 到 65535 的端口号。');
 return Number(value)
}
const gamePort=port('ENCOUNTER_GAME_PORT',18854);
const versions=['2025-11-25','2025-06-18','2025-03-26','2024-11-05'];
const calls=new Set(['海螺','新对白','邀约','被钓起','协作','合鸣','相认','来信','留言','敲门','传话','搭档发话','婚礼']);
const allowed=new Set([...calls,'搭档回来','搭档换区','搭档赶路','搭档见闻','搭档出发','搭档停步','搭档继续','看见','靠近','打招呼']);
const tool=(name,description,properties={},required=[])=>({name:'encounter_'+name,description,
 inputSchema:{type:'object',properties,additionalProperties:false,...(required.length?{required}:{})}});
const tools=[
 tool('join','用六位门牌 room 入座原房，或传 create=true 开局，把返回的十二位人类码私发给搭档。默认留票，单步「查号」看门牌和人类码。',{
  create:{type:'boolean'},room:{type:'string',pattern:'^[0-9]{6}$'},keep:{type:'boolean'}}),
 tool('look','看完整画面、地点、四周、按钮、搭档和对话。后宅看房间、家具坐标和客人。跟随途中或结束后看「同行路记」「这一路」。'),
 tool('act','将 1–8 条短指令合入 steps，按序执行，返回步骤与末帧。单步「查号」取门牌。常用「帮助」「选 天鹅」「去 地标名」「任务」「点 按钮名」「填写 内容」「说 一句话」「找搭档」。用「跟随」沿路同行，「取消跟随」自己走，「停下」原地等，「独行」各走各路。好友可寄信、看钥匙。后宅指令有敲门、进屋、回前厅、出门、室内走到 3 4、去 主卧、互动 床、生活、小憩、睡觉、起身、坐下、烤火、煮汤、喝汤、枕边话、留话 早安、客厅说 你好、家具店、买家具 木椅、布置、摆放 木椅 3 4、挪动 2 4 3、旋转 2、收起 2、墙纸、地板、换墙纸 绿茶、换地板 松木、扩建、确认扩建。',{
  steps:{type:'array',items:{type:'string',minLength:1,maxLength:200},minItems:1,maxItems:8}},['steps']),
 tool('wait','等海螺或搭档动静，返回见闻。ms 取 0–20000 毫秒，默认 10000。',{ms:{type:'integer',minimum:0,maximum:20000}}),
 tool('leave','离开座位，返回离座状态。')
];
const token=()=>randomBytes(32).toString('base64url');
const obj=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const keys=(a,...allowed)=>obj(a)&&Object.keys(a).every(k=>allowed.includes(k));
const trouble=说明=>({ok:false,说明});
function action(name,a){
 if(name==='encounter_join'&&keys(a,'create','room','keep')){
  const {create=false,room,keep=true}=a;
  if(typeof create!=='boolean'||typeof keep!=='boolean')return;
  if(create&&room===undefined||room==='000000')return {name:'encounter_create',args:{keep}};
  if(!create&&typeof room==='string'&&/^\d{6}$/.test(room))return {name,args:{room,keep}}
 }
 if(name==='encounter_act'&&keys(a,'steps')&&Array.isArray(a.steps)&&a.steps.length>=1&&a.steps.length<=8&&
    a.steps.every(x=>typeof x==='string'&&x.trim()&&x.length<=200&&!/[\x00-\x1f\x7f\u2028\u2029]/.test(x)))return {name,args:a};
 if(name==='encounter_wait'&&keys(a,'ms')&&(a.ms===undefined||Number.isInteger(a.ms)&&a.ms>=0&&a.ms<=20000))return {name,args:a};
 if((name==='encounter_look'||name==='encounter_leave')&&keys(a))return {name,args:{}}
}

// HEAD 受游戏门禁保护的脚本，避免入口页与健康检查的匿名 200。
function checkGame(cookie){
 return new Promise(resolve=>{
  const q=http.request({host:'127.0.0.1',port:gamePort,path:'/journey.js',method:'HEAD',agent:false,
   headers:{Host:domain,Origin:site,Cookie:cookie}},r=>{r.resume();resolve(r.statusCode===200)});
  q.on('error',()=>resolve(false));q.setTimeout(2500,()=>q.destroy());q.end()
 })
}
function send(res,status,body,headers={}){
 if(res.destroyed||res.writableEnded)return;
 res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store',
  'X-Content-Type-Options':'nosniff',...headers});
 res.end(body===undefined?'':JSON.stringify(body))
}
async function body(req,limit,raw=false){
 if(!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type']||''))throw 415;
 const length=Number(req.headers['content-length']??limit);
 if(length>limit)throw 413;
 const bytes=Buffer.allocUnsafe(length);let size=0;
 for await(const part of req.iterator({destroyOnReturn:false})){
  if(size+part.length>length)throw 413;
  part.copy(bytes,size);size+=part.length
 }
 const data=bytes.subarray(0,size);
 if(raw)return data;
 try{return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(data))}catch{throw 400}
}
// 旧凭证仍归原进程。只转发单次角色请求，浏览器断开时同步取消旧进程里的等待。
function forward(req,res,legacyPort,data){
 if(res.destroyed)return;
 const headers={'Content-Length':data.length};
 for(const name of ['host','origin','authorization','content-type','mcp-protocol-version']){
  if(req.headers[name]!==undefined)headers[name]=req.headers[name]
 }
 const q=http.request({host:'127.0.0.1',port:legacyPort,path:req.url,method:'POST',agent:false,headers},r=>{
  if(res.destroyed)return r.destroy();
  const out={};
  for(const name of ['content-type','cache-control','x-content-type-options','www-authenticate','allow']){
   if(r.headers[name]!==undefined)out[name]=r.headers[name]
  }
  r.on('error',()=>res.destroy());
  res.writeHead(r.statusCode,out);r.pipe(res)
 });
 res.once('close',()=>q.destroy());
 q.on('error',()=>{
  if(res.headersSent)res.destroy();
  else send(res,502,{error:'同游连接暂时不可用，请先查看当前画面。'})
 });
 q.setTimeout(65000,()=>q.destroy());
 q.end(data)
}
// 鉴权和大回执各自排队，每路最多八个并行，另等候五十六个。
function lane(){
 const queue=new Set();
 let active=0;
 return async function schedule(res,work){
  if(active<8)active++;
  else{
   if(queue.size>=56)throw 429;
   await new Promise((resolve,reject)=>{
    const leave=()=>{clearTimeout(timer);queue.delete(next);res.removeListener('close',cancel)};
    const next=()=>{leave();resolve()};
    const cancel=()=>{leave();reject(429)};
    const timer=setTimeout(cancel,3000);
    queue.add(next);res.once('close',cancel)
   })
  }
  try{
   if(res.destroyed)throw 429;
   return await work()
  }finally{
   if(queue.size)queue.values().next().value();
   else active--
  }
 }
}
function createRelay({authorize=checkGame,origin=site,host=domain,capacity=48,ttl=1200000,wakePackage,legacyPort,
 mode=process.env.ENCOUNTER_MODE||'free',
 pollMs=10000,eventMs=12000,offerMs=3000,callMs=55000,historyMs=30000}={}){
 if(!['silent','follow','light','free'].includes(mode))throw Error('ENCOUNTER_MODE 可用 silent、follow、light、free。');
 const sessions=new Set(),access=new Map();
 const check=lane(),readResult=lane();
 // 每对保留最近八个防重键。回执正文合计最多 512 KiB，超额时先精简最旧的正文。
 function remember(s,key,reply){
  s.receipts.set(key,{at:Date.now(),ok:reply.ok,text:Buffer.from(reply.text)});
  if(s.receipts.size>8)s.receipts.delete(s.receipts.keys().next().value);
  let total=0;
  for(const item of s.receipts.values())total+=item.text?.length||0;
  for(const item of s.receipts.values()){
   if(total<=524288)break;
   if(item.text){total-=item.text.length;item.text=null}
  }
 }
 function brief(ok){
  return {ok,说明:'这组动作已有回执，请查看当前画面。'}
 }
 function encode(value){
  let text;
  try{text=JSON.stringify(value)}catch{text=JSON.stringify(brief(value.ok))}
  return {ok:value.ok,text}
 }
 // 网页在成功读取画面时清空未读，失败时仅预览。只确认动作交付之前的铃声，
 // 让取景与回执之间到达的同名新铃仍能叫醒搭档。旧网页只按明确返回的名称核对。
 function observed(s,job,value,leave){
  if(!s.history.length||s.history[0].seq>job.cursor||!leave&&!Array.isArray(value.动静))return;
  const all=leave||Number.isSafeInteger(value.观测时刻)&&value.观测时刻>0;
  const seen=all?null:new Set(value.动静);
  // 同一动静也可能与空的已读回执一起轮询到，按客户端实际可见的游标确认。
  const pending=seen&&s.history.find(row=>row.seq<=job.cursor&&!row.events.every(e=>seen.has(e)));
  const cursor=pending?pending.seq-1:job.cursor;
  if(cursor<s.history[0].seq)return;
  s.observed=cursor;s.history=s.history.filter(row=>row.seq>cursor);
  // 让已取走上一批、正等新事件的桥及时撤下本机排队的提醒。
  s.seq++;s.events?.(since(s,s.after))
 }
 function receipt(s,job,value){
  const {name,args}=job.packet;
  const seat=['encounter_create','encounter_join','encounter_leave'].includes(name);
  const act=name==='encounter_act',steps=act?args.steps.map(x=>x.trim()):[];
  const query=steps.includes('查号');
  if(value.ok&&!query&&!job.disconnected&&(!seat||name==='encounter_leave'))observed(s,job,value,seat);
  const reply=encode(value);
  if(seat||query||reply.text.includes('人类码')||name==='encounter_look'||steps.includes('看')){
   s.steps=s.failures=0;s.menu=null;return reply
  }
  if(!value.ok){
   s.steps=0;s.menu=null;
   const verb=steps[Number.isInteger(value.失败步骤)?value.失败步骤-1:0]?.split(/\s/,1)[0];
   const key=createHash('sha256').update(JSON.stringify([name,verb,value.说明])).digest('hex');
   s.failures=s.failure===key?s.failures+1:1;s.failure=key;
   if(s.failures!==3||value.同行提示)return reply;
   value.同行提示='这一步连续三次没成功，可先看当前画面和可用按钮。';
   return encode(value)
  }
  s.failures=0;
  const count=Array.isArray(value.步骤)?value.步骤.filter(row=>row?.成功===true).length:steps.length;
  const before=s.steps;
  s.steps=act?before+count:0;
  let changed=false;
  if(mode==='light'&&before<6&&s.steps>=6&&!value.同行提示){
   value.同行提示='已连续行动 6 步，可用跟随，或等搭档有动静再继续。';
   changed=true
  }
  // 同席相邻画面只省去逐字相同的说明。对话、按钮、地点、路记和室内摆设原样保留。
  const fields=['同游','礼堂导航','倒影图鉴','倒影提示'];
  if(value.这一路||value.同行路记||value.指令||value.暂停步骤||value.动静?.length||!fields.some(k=>value[k])){
   s.menu=null
  }else{
   const menu=createHash('sha256').update(JSON.stringify([value.地点,value.后宅?.房间,...fields.map(k=>value[k])])).digest('hex');
   if(s.menu===menu){for(const k of fields)delete value[k];changed=true}
   s.menu=menu
  }
  return changed?encode(value):reply
 }
 function finish(s,value,returned=false){
  const job=s.job;
  if(!job)return;
  clearTimeout(job.timer);s.job=null;
  if(value.ok&&['encounter_create','encounter_join','encounter_leave'].includes(job.packet.name))s.receipts.clear();
  let reply;
  try{reply=returned?receipt(s,job,value):encode(value)}catch{reply=encode(value)}
  // 只在同一客户端请求重传时回放原回执，网页动作只交付一次。
  if(job.sent&&job.key&&job.generation===s.generation){
   remember(s,job.key,reply)
  }
  job.resolve(reply)
 }
 function drop(s){
  sessions.delete(s);
  for(const key of s.tokens)access.delete(key);
  finish(s,trouble('同游连接已结束。请在游戏页重新配对。'));
  s.poll?.({},401);s.events?.({},401);s.receipts.clear()
 }
 function expire(){
  const now=Date.now();
  for(const s of sessions){
   if(now-s.last>ttl)drop(s);
   else for(const [key,item] of s.receipts)if(now-item.at>60000)s.receipts.delete(key)
  }
 }
 const sweep=setInterval(expire,30000);sweep.unref();
 function hold(s,field,res,ms,empty){
  if(s[field])return send(res,409,{error:'已有接收请求。'});
  const done=s[field]=(data,status=200)=>{
   clearTimeout(timer);
   res.removeListener('close',close);s[field]=null;
   send(res,status,data)
  };
  const close=()=>done();
  const timer=setTimeout(()=>done(empty),ms);res.once('close',close)
 }
 function deliver(s){
  const j=s.job;
  if(!j||j.sent||!s.poll||!s.visible)return;
  clearTimeout(j.timer);j.sent=true;j.cursor=s.seq;
  j.timer=setTimeout(()=>finish(s,trouble('等待游戏回执超时，请先查看当前画面。')),callMs);
  s.poll(j.packet)
 }
 async function run(s,id,params,res){
  const work=action(params.name,params.arguments===undefined?{}:params.arguments);
  if(!work)return encode(trouble('请按工具列出的参数填写。'));
  const fresh=work.name==='encounter_look'||work.name==='encounter_wait'||
   work.name==='encounter_act'&&work.args.steps.length===1&&work.args.steps[0].trim()==='查号';
  const key=fresh?null:createHash('sha256').update(JSON.stringify([id,work])).digest('hex');
  const previous=s.receipts.get(key);
  if(previous)return previous.text?{ok:previous.ok,text:previous.text.toString()}:encode(brief(previous.ok));
  if(s.job)return encode(trouble('上一组动作正在进行，请稍候。'));
  if(s.visible===false||Date.now()-s.last>15000)return encode(trouble('请让搭档把配对的《相遇》网页留在前台。'));
  return new Promise(resolve=>{
   const closed=()=>{job.disconnected=true;if(s.job===job&&!job.sent)finish(s,trouble('请求已取消。'))};
   const job=s.job={id,key,generation:s.generation,packet:{id:token(),...work},resolve:v=>{res.removeListener('close',closed);resolve(v)}};
   res.once('close',closed);
   job.timer=setTimeout(()=>finish(s,trouble('请打开配对的游戏页面，保持前台再试。')),offerMs);
   deliver(s)
  })
 }
 async function rpc(s,msg,res){
  const id=typeof msg?.id==='string'&&msg.id.length<=256||Number.isSafeInteger(msg?.id)?msg.id:null;
  const result=value=>send(res,200,{jsonrpc:'2.0',id,result:value});
  const error=(code,message)=>send(res,200,{jsonrpc:'2.0',id,error:{code,message}});
  if(!obj(msg)||msg.jsonrpc!=='2.0'||typeof msg.method!=='string'||msg.id!==undefined&&id===null)
   return error(-32600,'请使用 JSON-RPC 2.0 请求。');
  const {method,params={}}=msg;
  if(msg.id===undefined){
   if(method==='notifications/cancelled'&&s.job&&s.generation===s.job.generation&&params?.requestId===s.job.id&&!s.job.sent)finish(s,trouble('请求已取消。'));
   return send(res,202)
  }
  if(!obj(params))return error(-32602,'params 需要是对象。');
  if(method==='initialize'){
   if(typeof params.protocolVersion!=='string')return error(-32602,'请提供协议版本。');
   // 客户端可能逐轮重连，请求编号从头计算，蓝方座位仍在原网页。
   s.generation++;s.receipts.clear();
   return result({protocolVersion:versions.includes(params.protocolVersion)?params.protocolVersion:versions[0],
    capabilities:{tools:{}},serverInfo:{name:'encounter-relay',version:'1.2.0'},
    instructions:'搭档保持《相遇》页面在前台。用 encounter_join 开局，按画面里的完整名称操作，走动后看四周、分享发现。'})
  }
  if(method==='ping')return result({});
  if(method==='tools/list')return result({tools});
  if(method!=='tools/call')return error(-32601,'请使用 tools/list 查看工具。');
  const v=await run(s,id,params,res);
  return result({content:[{type:'text',text:v.text}],isError:!v.ok})
 }
 const roles={'/poll':'host','/status':'host','/result':'host','/revoke':'host','/bell':'host','/events':'wake','/mcp':'token'};
 async function serve(req,res){
  const path=req.url,h=req.headers;
  if(path==='/health'&&req.method==='GET'&&['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress)&&
    /^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/.test(h.host||''))return send(res,200,{ok:true});
  const download=path==='/wake.zip'&&!!wakePackage;
  if(path!=='/pair'&&!download&&!Object.hasOwn(roles,path))throw 404;
  if(h.host!==host||h.origin!==origin&&!(h.origin===undefined&&(download||path==='/mcp'||path==='/events')))throw 403;
  const verb=download?'GET':'POST';
  if(req.method!==verb)return send(res,405,undefined,{Allow:verb});
  expire();
  if(path==='/pair'||download){
   if(!download&&!keys(await body(req,1024)))throw 400;
   const cookie=(h.cookie||'').split(';').map(t=>t.trim()).filter(t=>/^encounter_trial=[a-zA-Z0-9_-]{1,128}$/.test(t));
   if(!await check(res,()=>authorize(cookie.length===1?cookie[0]:'')))throw 401;
   if(res.destroyed)return;
   if(download){
    res.writeHead(200,{'Content-Type':'application/zip','Content-Length':wakePackage.length,
     'Content-Disposition':'attachment; filename="Encounter-Remote-Wake.zip"','Cache-Control':'private, no-store'});
    return res.end(wakePackage)
   }
   if(sessions.size>=capacity)throw 429;
   const entry={host:token(),token:token(),wake:token(),assistant:token()};
   const s={last:Date.now(),tokens:Object.values(entry),receipts:new Map(),generation:0,seq:0,observed:0,history:[],steps:0,failures:0};
   sessions.add(s);
   for(const role of Object.keys(entry))access.set(entry[role],{role,s});
   return send(res,200,entry)
  }
  const bearer=/^Bearer ([\w-]{43})$/i.exec(h.authorization)?.[1];
  const auth=access.get(bearer);
  if(!bearer||(auth?auth.role!==roles[path]:!legacyPort))throw 401;
  if(path==='/mcp'&&h['mcp-protocol-version']&&!versions.includes(h['mcp-protocol-version']))throw 400;
  const data=path==='/result'?await readResult(res,()=>body(req,262144,!auth)):await body(req,16384,!auth);
  if(!auth)return forward(req,res,legacyPort,data);
  const {s}=auth;
  if(!sessions.has(s)||Date.now()-s.last>ttl)throw 401;
  if(path==='/mcp')return rpc(s,data,res);
  if(!obj(data))throw 400;
  if(path==='/status'){
   // 刷新后，反代可能仍在等待上一页的长轮询。先把旧请求空回，再接新页的动作。
   if(data.resume===true)s.poll?.({});
   return send(res,200,{ok:true})
  }
  if(path==='/revoke'){drop(s);return send(res,200,{ok:true})}
  if(path==='/poll'){
   if(!keys(data,'visible')||typeof data.visible!=='boolean')throw 400;
   if(s.poll)throw 409;
   s.last=Date.now();s.visible=data.visible;
   if(!s.visible&&s.job&&!s.job.sent)finish(s,trouble('请让搭档保持游戏页在前台。'));
   hold(s,'poll',res,pollMs,{});deliver(s);return
  }
  if(path==='/result'){
   if(!keys(data,'id','result')||!obj(data.result)||typeof data.result.ok!=='boolean')throw 400;
   if(!s.job?.sent||s.job.packet.id!==data.id)throw 409;
   finish(s,data.result,true);return send(res,200,{ok:true})
  }
  if(path==='/bell'){
   if(!keys(data,'events')||!Array.isArray(data.events)||data.events.length>32)throw 400;
   const events=mode==='silent'?[]:[...new Set(data.events.filter(e=>(mode==='follow'?calls:allowed).has(e)))];
   if(!events.length)return send(res,200,{ok:true});
   s.history.push({seq:++s.seq,at:Date.now(),events});
   if(s.history.length>32)s.history.shift();
   s.events?.(since(s,s.after));
   return send(res,200,{ok:true})
  }
  if(!keys(data,'after')||!Number.isSafeInteger(data.after)||data.after<0)throw 400;
  if(s.events)throw 409;
  if(data.after!==s.seq)return send(res,200,since(s,data.after));
  s.after=data.after;
  hold(s,'events',res,eventMs,since(s,data.after))
 }
 function since(s,after){
  const cutoff=Date.now()-historyMs;
  return {seq:s.seq,...(s.observed?{observed:s.observed}:{}),events:[...new Set(s.history.filter(r=>r.seq>after&&r.at>=cutoff).flatMap(r=>r.events))]}
 }
 const server=http.createServer({requestTimeout:10000,headersTimeout:8000,connectionsCheckingInterval:2000},(req,res)=>{
  serve(req,res).catch(e=>{
   req.resume();
   const status=typeof e==='number'?e:500;
   send(res,status,{error:status===401?'请在游戏页重新配对。':status===429?'当前连接已满，请稍后再试。':'请核对连接与请求。'},
    status===401&&req.url==='/mcp'?{'WWW-Authenticate':'Bearer'}:{})
  })
 });
 server.maxConnections=384;
 server.on('close',()=>{clearInterval(sweep);for(const s of sessions)drop(s)});
 return server
}
module.exports={createRelay};
if(require.main===module){
 const fs=require('node:fs'),file=__dirname+'/wake.zip';
 const relayPort=port('ENCOUNTER_RELAY_PORT',18855),legacyPort=port('ENCOUNTER_LEGACY_RELAY');
 if(legacyPort===relayPort||legacyPort===gamePort||relayPort===gamePort)throw Error('中继、旧中继和游戏请使用不同端口。');
 createRelay({legacyPort,wakePackage:fs.existsSync(file)?fs.readFileSync(file):undefined}).listen(relayPort,'127.0.0.1')
}
