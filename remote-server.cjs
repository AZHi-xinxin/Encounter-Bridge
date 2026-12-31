#!/usr/bin/env node
'use strict';
// 仅转交本页配对的文字游戏动作。页面、MCP 工具和事件读取各用独立的临时凭证。
const http=require('node:http');
const fs=require('node:fs');
const {randomBytes,createHash}=require('node:crypto');
const domain='consult.azhi-xinxin.cn',site='https://'+domain;
const inviteSeconds=600;
const guideFiles={
 '/guide.md':'text/markdown; charset=utf-8','/guide.html':'text/html; charset=utf-8',
 '/guide/meadow.jpg':'image/jpeg','/guide/step1.png':'image/png',
 '/guide/step2.png':'image/png','/guide/step3.png':'image/png'
};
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
 tool('look','看完整画面、地点、四周、按钮、搭档和对话。「烟花」记录谁放了什么、响声和形状。后宅看房间、家具坐标和客人。跟随途中或结束后看「同行路记」「这一路」。'),
 tool('act','将 1–8 条短指令合入 steps，按序执行，返回步骤与末帧。单步「查号」取门牌。「找烟花摊」看价，「买烟花 心心相映」自动到摊买一支，「放烟花」点燃刚买的烟花。被磁铁吸住用「挣脱」。在原野打开「奇遇衣饰」，戴上大尾巴后用「开屏」「收屏」。常用「帮助」「选 天鹅」「去 地标名」「任务」「点 按钮名」「填写 内容」「说 一句话」「找搭档」。用「跟随」沿路同行，「取消跟随」自己走，「停下」原地等，「独行」各走各路。好友可寄信、看钥匙。后宅指令有敲门、进屋、回前厅、出门、室内走到 3 4、去 主卧、互动 床、生活、小憩、睡觉、起身、坐下、烤火、煮汤、喝汤、枕边话、留话 早安、客厅说 你好、家具店、买家具 木椅、布置、摆放 木椅 3 4、挪动 2 4 3、旋转 2、收起 2、墙纸、地板、换墙纸 绿茶、换地板 松木、扩建、确认扩建。',{
  steps:{type:'array',items:{type:'string',minLength:1,maxLength:200},minItems:1,maxItems:8}},['steps']),
 tool('wait','等海螺或搭档动静，返回见闻。ms 取 0–20000 毫秒，默认 10000。',{ms:{type:'integer',minimum:0,maximum:20000}}),
 tool('leave','离开座位，返回离座状态。')
];
const playTools=tools.filter(t=>['encounter_look','encounter_act','encounter_wait'].includes(t.name))
 .map(t=>({...t,description:t.description.replace('单步「查号」取门牌。','')}));
const accountAction=/^(?:(?:点|选)\s+)?(?:查号|退出|双人房|双人同游|创建小屋|加入小屋|退出小屋|接上旅程|我来操作蓝方|让搭档接蓝方|保存蓝方到账号|查看我的人类码|回到单人|回到首页|新的旅程|旅途设置|留一张回程票|留票再走|取消回程票)(?:\s|$)/;
function gameplay(work){
 return playTools.some(t=>t.name===work.name)&&
  !work.args.steps?.some(line=>line.trimStart().startsWith('{')||accountAction.test(line.trim()))
}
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
// 只有已配对的网页能交给本次蓝方一个限时的出游许可。回环请求沿用游戏门禁。
function visitTrip({cookie,room,permit},extra={}){
 const data=JSON.stringify({op:'agent',room,permit,...extra});
 return new Promise((resolve,reject)=>{
  const req=http.request({hostname:'127.0.0.1',port:gamePort,path:'/api/outing',method:'POST',
   agent:false,headers:{Host:domain,Origin:site,Cookie:cookie,'Content-Type':'application/json',
    'Content-Length':Buffer.byteLength(data)}},res=>{
    const parts=[];let total=0;
    res.on('error',reject);
    res.on('data',chunk=>{if((total+=chunk.length)>65536)res.destroy(Error('旅途记录过长'));else parts.push(chunk)});
    res.on('end',()=>{
     try{
      const value=JSON.parse(Buffer.concat(parts));
      if(res.statusCode===200&&typeof value.ok==='boolean')resolve(value);
      else reject(res.statusCode===403||res.statusCode===401?403:503)
     }catch{reject(503)}
    })
  });
  req.on('error',reject);req.setTimeout(3800,()=>req.destroy());req.end(data)
 })
}
const claimHelp={
 next:'请将 humanCode 或 room 私发给邀请人，回游戏点「在这里玩」。将 token 单独保存在本次私有环境。',
 url:site+'/encounter/link/mcp',method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer <token>'},
 example:{jsonrpc:'2.0',id:'本次唯一编号',method:'tools/call',params:{name:'encounter_look',arguments:{}}},
 use:'读取 result.content[0].text。用 encounter_act，arguments 为 {"steps":["帮助"]}。可用「查看任务」「查看 搭档」「等面板」「等按钮 账本」。暂停按回执的继续指令接续。蓝方小旅行按「可用动作」操作。本轮用 encounter_wait 等动静，最长 20000 毫秒。回到原会话用 encounter_look 查「搭档消息」，按编号读新话，用 encounter_act 的「说」回复。重试同一动作沿用原编号。小旅行可在后台操作，双人同行请搭档回前台。'
};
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
function forward(req,res,legacyPort,data,guide=false){
 if(res.destroyed)return;
 const headers={'Content-Length':data.length};
 for(const name of ['host','origin','authorization','content-type','mcp-protocol-version']){
  if(req.headers[name]!==undefined)headers[name]=req.headers[name]
 }
 const q=http.request({host:'127.0.0.1',port:legacyPort,path:req.url,method:'POST',agent:false,headers},r=>{
  if(res.destroyed)return r.destroy();
  if(req.url==='/claim'&&r.statusCode===404){r.resume();return expiredInvite(res)}
  if(guide&&req.url==='/claim'&&r.statusCode===200){
   // 旧中继只认 invite，由当前入口补齐领取指南。
   return body(r,4096).then(receipt=>{
    if(!receipt?.ok||!receipt.token)throw Error();
    send(res,200,{...receipt,guide:claimHelp})
   }).catch(()=>{r.destroy();send(res,502,trouble('请先查看邀请状态。'))})
  }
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
function expiredInvite(res){
 send(res,410,{error:'请让搭档重新复制一份邀请。'})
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
function createRelay({authorize=checkGame,outing=visitTrip,origin=site,host=domain,capacity=48,ttl=1200000,wakePackage,legacyPort,
 mode=process.env.ENCOUNTER_MODE||'free',
 pollMs=10000,eventMs=12000,offerMs=3000,callMs=55000,historyMs=30000}={}){
 if(!['silent','follow','light','free'].includes(mode))throw Error('ENCOUNTER_MODE 可用 silent、follow、light、free。');
 const sessions=new Set(),access=new Map(),offers=new Map();
 const pages=new Map();
 for(const [path,type] of Object.entries(guideFiles)){
  const file=__dirname+path;
  if(fs.existsSync(file))pages.set(path,{type,body:fs.readFileSync(file)})
 }
 const check=lane(),readResult=lane();
 // 每对保留最近八个防重键。回执正文合计最多 512 KiB，超额时先精简最旧的正文。
 function remember(s,job,reply){
  s.receipts.set(job.key,{client:job.client,at:Date.now(),ok:reply.ok,text:Buffer.from(reply.text)});
  if(s.receipts.size>8)s.receipts.delete(s.receipts.keys().next().value);
  let total=0;
  for(const item of s.receipts.values())total+=item.text?.length||0;
  for(const item of s.receipts.values()){
   if(total<=524288)break;
   if(item.text){
    total-=item.text.length;
    const {身后}=JSON.parse(item.text);
    if(身后==='【那只蟑螂怪一直跟在你身后……🪳】')item.身后=身后;
    item.text=null
   }
  }
 }
 function resetClient(client){
  client.generation++;
  for(const [key,item] of client.s.receipts)if(item.client===client)client.s.receipts.delete(key)
 }
 function forgetOffer(s){
  if(s.offer){offers.delete(s.offer.invite);delete s.offer}
 }
 function cancelOffer(s){
  forgetOffer(s);delete s.trip;
  if(!s.guest)return;
  const client=access.get(s.guest);
  access.delete(s.guest);delete s.guest;
  resetClient(client);
  if(s.job?.client===client)finish(s,trouble('本次邀请已结束。'))
 }
 function claim(req,res,data){
  if(!keys(data,'invite','guide')||data.guide!==undefined&&data.guide!==true||typeof data.invite!=='string'||!/^[\w-]{22}$/.test(data.invite))throw 400;
  expire();
  const s=offers.get(data.invite);
  if(!s)return legacyPort?forward(req,res,legacyPort,Buffer.from(JSON.stringify({invite:data.invite})),data.guide):expiredInvite(res);
  // 领取和替换授权同步完成，手机切换应用时也能领到本局号码。
  const {room,humanCode}=s.offer;
  cancelOffer(s);
  s.guest=token();s.claimed=true;
  access.set(s.guest,{role:'token',s,room,generation:0,steps:0});
  s.poll?.({invitation:'claimed'});
  send(res,200,{ok:true,room,humanCode,token:s.guest,...(data.guide?{guide:claimHelp}:{})})
 }
 function brief(ok){
  return {ok,说明:'这组动作已有回执，请查看当前画面。'}
 }
 function encode(value){
  let text;
  // 连续动作提示也写在故事结尾之前。回执精简时只保留本次的尾声。
  if(value.身后){const line=value.身后;delete value.身后;value.身后=line}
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
  const {name,args}=job.packet,{client}=job;
  if(client.room&&typeof value.指令==='string')
   value.指令=value.指令.replace('。单独用「查号」查看本局门牌和人类码。','');
  const seat=['encounter_create','encounter_join','encounter_leave'].includes(name);
  const act=name==='encounter_act',steps=act?args.steps.map(x=>x.trim()):[];
  const query=steps.includes('查号');
  if(value.ok&&!query&&!job.disconnected&&(!seat||name==='encounter_leave'))observed(s,job,value,seat);
  const reply=encode(value);
  if(seat||query||reply.text.includes('人类码')||name==='encounter_look'||steps.includes('看')){
   client.steps=client.failures=0;client.menu=null;return reply
  }
  if(!value.ok){
   client.steps=0;client.menu=null;
   const verb=steps[Number.isInteger(value.失败步骤)?value.失败步骤-1:0]?.split(/\s/,1)[0];
   const key=createHash('sha256').update(JSON.stringify([name,verb,value.说明])).digest('hex');
   client.failures=client.failure===key?client.failures+1:1;client.failure=key;
   if(client.failures!==3||value.同行提示)return reply;
   value.同行提示='这一步连续三次没成功，可先看当前画面和可用按钮。';
   return encode(value)
  }
  client.failures=0;
  const count=Array.isArray(value.步骤)?value.步骤.filter(row=>row?.成功===true).length:steps.length;
  const before=client.steps;
  client.steps=act?before+count:0;
  let changed=false;
  if(mode==='light'&&before<6&&client.steps>=6&&!value.同行提示){
   value.同行提示='已连续行动 6 步，可用跟随，或等搭档有动静再继续。';
   changed=true
  }
  // 同席相邻画面只省去逐字相同的说明。对话、按钮、地点、路记和室内摆设原样保留。
  const fields=['同游','礼堂导航','倒影图鉴','倒影提示'];
  if(value.这一路||value.同行路记||value.指令||value.暂停步骤||value.动静?.length||!fields.some(k=>value[k])){
   client.menu=null
  }else{
   const menu=createHash('sha256').update(JSON.stringify([value.地点,value.后宅?.房间,...fields.map(k=>value[k])])).digest('hex');
   if(client.menu===menu){for(const k of fields)delete value[k];changed=true}
   client.menu=menu
  }
  return changed?encode(value):reply
 }
 function finish(s,value,returned=false){
  const job=s.job;
  if(!job)return;
  clearTimeout(job.timer);s.job=null;
  if(value.ok&&['encounter_create','encounter_join','encounter_leave'].includes(job.packet.name)){
   cancelOffer(s);s.receipts.clear()
  }
  let reply;
  try{reply=returned?receipt(s,job,value):encode(value)}catch{reply=encode(value)}
  // 只在同一客户端请求重传时回放原回执，网页动作只交付一次。
  if(job.sent&&job.key&&job.generation===job.client.generation){
   remember(s,job,reply)
  }
  job.resolve(reply)
 }
 function drop(s){
  sessions.delete(s);cancelOffer(s);
  for(const key of s.tokens)access.delete(key);
  finish(s,trouble('同游连接已结束。请在游戏页重新配对。'));
  s.poll?.({},401);s.events?.({},401);s.receipts.clear()
 }
 function expire(){
  const now=Date.now();
  for(const s of sessions){
   if(now-s.last>ttl){drop(s);continue}
   if(s.offer&&now>=s.offer.expires)forgetOffer(s);
   for(const [key,item] of s.receipts)if(now-item.at>60000)s.receipts.delete(key)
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
 async function run(client,id,params,res){
  const {s,room,generation}=client;
  const work=action(params.name,params.arguments===undefined?{}:params.arguments);
  if(!work)return encode(trouble('请按工具列出的参数填写。'));
  if(room&&!gameplay(work))return encode(trouble('本局已入座，用 encounter_look 看画面，encounter_act 操作，encounter_wait 等动静。'));
  const fresh=work.name==='encounter_look'||work.name==='encounter_wait'||
   work.name==='encounter_act'&&work.args.steps.length===1&&work.args.steps[0].trim()==='查号';
  const key=fresh?null:createHash('sha256').update(JSON.stringify([room,id,work])).digest('hex');
  const previous=s.receipts.get(key);
  if(previous)return previous.text?{ok:previous.ok,text:previous.text.toString()}:encode({...brief(previous.ok),身后:previous.身后});
  if(s.job)return encode(trouble('上一组动作正在进行，请稍候。'));
  if(s.trip&&s.trip.client===client&&gameplay(work)){
   const trip=s.trip;
   try{
    const result=await check(res,()=>outing(trip,work.args.steps?{steps:work.args.steps,key}:{}));
    if(s.trip!==trip)return encode(trouble('蓝方已交接，请重新看画面。'));
    if(result.状态==='已回程')delete s.trip;
    const reply=encode(result);
    if(key&&client.generation===generation)remember(s,{key,client},reply);
    return reply
   }catch(e){
    if(e===403&&s.trip===trip)delete s.trip;
    return encode(trouble(e===403?'出游授权已结束，请重新看画面。':'请先查看出游路记，重试同一动作沿用原编号。'))
   }
  }
  if(s.visible===false||Date.now()-s.last>15000)
   return encode({...trouble('双人同行已暂停。请让搭档把配对的《相遇》网页留在前台，或在旅途设置开启蓝方小旅行。'),
    执行状态:'暂停',原因:'需要前台',未执行:work.args.steps||[]});
  return new Promise(resolve=>{
   const closed=()=>{job.disconnected=true;if(s.job===job&&!job.sent)finish(s,trouble('请求已取消。'))};
   const job=s.job={id,key,client,generation,packet:{id:token(),room,...work},resolve:v=>{res.removeListener('close',closed);resolve(v)}};
   res.once('close',closed);
   job.timer=setTimeout(()=>finish(s,trouble('请打开配对的游戏页面，保持前台再试。')),offerMs);
   deliver(s)
  })
 }
 async function rpc(client,msg,res){
  const {s,room}=client;
  const id=typeof msg?.id==='string'&&msg.id.length<=256||Number.isSafeInteger(msg?.id)?msg.id:null;
  const result=value=>send(res,200,{jsonrpc:'2.0',id,result:value});
  const error=(code,message)=>send(res,200,{jsonrpc:'2.0',id,error:{code,message}});
  if(!obj(msg)||msg.jsonrpc!=='2.0'||typeof msg.method!=='string'||msg.id!==undefined&&id===null)
   return error(-32600,'请使用 JSON-RPC 2.0 请求。');
  const {method,params={}}=msg;
  if(msg.id===undefined){
   if(method==='notifications/cancelled'&&s.job?.client===client&&client.generation===s.job.generation&&params?.requestId===s.job.id&&!s.job.sent)finish(s,trouble('请求已取消。'));
   return send(res,202)
  }
  if(!obj(params))return error(-32602,'params 需要是对象。');
  if(method==='initialize'){
   if(typeof params.protocolVersion!=='string')return error(-32602,'请提供协议版本。');
   // 客户端可能逐轮重连，请求编号从头计算，蓝方座位仍在原网页。
   resetClient(client);
   return result({protocolVersion:versions.includes(params.protocolVersion)?params.protocolVersion:versions[0],
    capabilities:{tools:{}},serverInfo:{name:'encounter-relay',version:'1.3.0'},
    instructions:room?'已在本局蓝方入座。搭档保持游戏页在前台，用 encounter_look 看画面，按完整按钮名操作。':
     '搭档保持《相遇》页面在前台。用 encounter_join 开局，按画面里的完整名称操作，走动后看四周、分享发现。'})
  }
  if(method==='ping')return result({});
  if(method==='tools/list')return result({tools:room?playTools:tools});
  if(method!=='tools/call')return error(-32601,'请使用 tools/list 查看工具。');
  const v=await run(client,id,params,res);
  return result({content:[{type:'text',text:v.text}],isError:!v.ok})
 }
 const roles={'/poll':'host','/status':'host','/result':'host','/revoke':'host','/bell':'host',
  '/offer':'host','/outing':'host','/cancel-offer':'host','/events':'wake','/mcp':'token'};
 async function serve(req,res){
  const path=req.url,h=req.headers;
  if(path==='/health'&&req.method==='GET'&&['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress)&&
    /^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/.test(h.host||''))return send(res,200,{ok:true});
  const download=path==='/wake.zip'&&!!wakePackage,manual=pages.get(path);
  if(path!=='/pair'&&path!=='/claim'&&!download&&!manual&&!Object.hasOwn(roles,path))throw 404;
  if(h.host!==host||h.origin!==origin&&!(h.origin===undefined&&(download||manual||path==='/claim'||path==='/mcp'||path==='/events')))throw 403;
  const verb=download||manual?'GET':'POST';
  if(req.method!==verb&&!(manual&&req.method==='HEAD'))return send(res,405,undefined,{Allow:manual?'GET, HEAD':verb});
  if(manual){
   res.writeHead(200,{'Content-Type':manual.type,'Content-Length':manual.body.length,
    'Cache-Control':manual.type.startsWith('image/')?'public, max-age=3600':'no-store',
    'Content-Security-Policy':"default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'",
    'Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff'});
   return res.end(req.method==='HEAD'?undefined:manual.body)
  }
  if(path==='/claim'){
   if(h.authorization!==undefined)throw 400;
   return claim(req,res,await body(req,1024))
  }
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
   const s={last:Date.now(),tokens:Object.values(entry),receipts:new Map(),seq:0,observed:0,history:[]};
   sessions.add(s);
   for(const role of Object.keys(entry))access.set(entry[role],{role,s,generation:0,steps:0});
   return send(res,200,entry)
  }
  const bearer=/^Bearer ([\w-]{43})$/i.exec(h.authorization)?.[1];
  const auth=access.get(bearer);
  if(!bearer||(auth?auth.role!==roles[path]:!legacyPort))throw 401;
  if(path==='/mcp'&&h['mcp-protocol-version']&&!versions.includes(h['mcp-protocol-version']))throw 400;
  const data=path==='/result'?await readResult(res,()=>body(req,262144,!auth)):await body(req,16384,!auth);
  if(!auth)return forward(req,res,legacyPort,data);
  const {s}=auth;
  if(access.get(bearer)!==auth||Date.now()-s.last>ttl)throw 401;
  if(path==='/mcp')return rpc(auth,data,res);
  if(!obj(data))throw 400;
  if(path==='/outing'){
   if(!keys(data,'room','permit')||typeof data.room!=='string'||!/^\d{6}$/.test(data.room)
       ||typeof data.permit!=='string'||!/^[-\w]{43}$/.test(data.permit))throw 400;
   const client=access.get(s.guest||s.tokens[1]);
   if(!client||client.room&&client.room!==data.room||s.job||s.offer)throw 409;
   const cookie=(h.cookie||'').split(';').map(c=>c.trim()).find(c=>/^encounter_trial=[a-zA-Z0-9_-]{1,128}$/.test(c))||'';
   const trip={room:data.room,permit:data.permit,cookie,client};
   let info;
   try{info=await check(res,()=>outing(trip))}catch(e){throw e===403?403:503}
   if(info?.状态!=='在路上'||!sessions.has(s)||client!==access.get(s.guest||s.tokens[1])||s.job||s.offer)throw 409;
   s.trip=trip;
   return send(res,200,{ok:true})
  }
  if(path==='/offer'){
   const {room,humanCode}=data;
   if(!keys(data,'room','humanCode')||typeof room!=='string'||!/^\d{6}$/.test(room)||room==='000000'||
      humanCode!==undefined&&(typeof humanCode!=='string'||!/^\d{12}$/.test(humanCode)))throw 400;
   if(s.guest&&access.get(s.guest).room!==room)cancelOffer(s);
   else forgetOffer(s);
   const invite=randomBytes(16).toString('base64url');
   s.claimed=false;
   s.offer={room,humanCode,invite,expires:Date.now()+inviteSeconds*1000};
   offers.set(invite,s);
   return send(res,200,{ok:true,invite,expiresIn:inviteSeconds})
  }
  if(path==='/cancel-offer'){
   if(!keys(data))throw 400;
   cancelOffer(s);return send(res,200,{ok:true})
  }
  if(path==='/status'){
   // 刷新后，反代可能仍在等待上一页的长轮询。先把旧请求空回，再接新页的动作。
   if(data.resume===true)s.poll?.({});
   if(data.invitation===true)return send(res,200,{ok:true,invitation:s.offer?'waiting':s.guest&&s.claimed?'claimed':'expired'});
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
 const file=__dirname+'/wake.zip';
 const relayPort=port('ENCOUNTER_RELAY_PORT',18855),legacyPort=port('ENCOUNTER_LEGACY_RELAY');
 if(legacyPort===relayPort||legacyPort===gamePort||relayPort===gamePort)throw Error('中继、旧中继和游戏请使用不同端口。');
 createRelay({legacyPort,wakePackage:fs.existsSync(file)?fs.readFileSync(file):undefined}).listen(relayPort,'127.0.0.1')
}
