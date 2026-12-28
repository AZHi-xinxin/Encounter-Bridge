#!/usr/bin/env node
'use strict';
// 保持原 stdio 会话。只有子进程发出的门铃可以触发本机回调。
const fs=require('node:fs');
const http=require('node:http');
const path=require('node:path');
const {createHmac,randomBytes,randomUUID}=require('node:crypto');
const {parseArgs}=require('node:util');
const {spawn}=require('node:child_process');
const {createInterface}=require('node:readline');

const help='node wake-bridge.cjs [--cloud | --port 18841] [--create [--no-keep] | --room 123456 [--keep | --no-keep]] [--callback-port 18843] [--mode silent|follow|light|free]\n'+
 '档位也可用 ENCOUNTER_MODE 指定。silent 静默，follow 只收呼唤和协作，light 轻量，free 自由。\n'+
 '用 ENCOUNTER_WAKE_KEY_FILE 指定独立密钥文件，首次运行 node wake-bridge.cjs --make-key。';
const modes=['silent','follow','light','free'];
const priority=new Set(['海螺','新对白','邀约','被钓起','协作','搭档回来','敲门','婚礼']);
const allowed=new Set([...priority,'搭档换区','搭档赶路','搭档见闻','搭档出发','搭档停步','搭档继续','看见','靠近']);
const follow=new Set(['海螺','新对白','邀约','被钓起','协作','合鸣','相认','来信','留言','敲门','传话','搭档发话','婚礼']);
const active=new Set([...allowed,...follow,'打招呼']);
function names(raw,mode){
 if(mode==='silent'||!Array.isArray(raw))return [];
 const list=mode==='follow'?follow:mode?active:allowed;
 return [...new Set(raw.filter(n=>list.has(n)))]
}
function options(args,env=process.env){
 const f=parseArgs({args,options:{mode:{type:'string'},cloud:{type:'boolean'},port:{type:'string'},room:{type:'string'},create:{type:'boolean'},
  keep:{type:'boolean'},'no-keep':{type:'boolean'},bell:{type:'boolean'},'callback-port':{type:'string'},'make-key':{type:'boolean'},help:{type:'boolean'}}}).values;
 if(f.help)return {help:true};
 f.mode??=env.ENCOUNTER_MODE;
 if(f['make-key']&&args.length===1)return {make:true};
 const port=p=>p===undefined||/^[1-9]\d{0,4}$/.test(p)&&Number(p)<=65535;
 if(f.mode!==undefined&&!modes.includes(f.mode)||f['make-key']||f['no-keep']&&(!(f.create||f.room)||f.keep)||!port(f.port)||!port(f['callback-port'])||f.cloud&&f.port||f.keep&&!f.room&&!f.create||f.create&&f.room||
   f.room!==undefined&&!/^\d{6}$/.test(f.room))throw Error();
 const cli=!!(f.room||f.create);
 const child=[cli?'companion.cjs':'文字同游.cjs'];
 if(f.mode!=='silent')child.push('--bell');
 if(!cli&&f.mode)child.push('--mode',f.mode);
 if(f.cloud)child.push('--cloud');
 if(f.port)child.push(...(cli?['--url','http://127.0.0.1:'+f.port+'/']:['--port',f.port]));
 if(f.create)child.push('--create');
 else if(f.room)child.push('--room',f.room);
 if(f.keep)child.push('--keep');
 if(f['no-keep'])child.push('--no-keep');
 return {cli,child,port:f.mode==='silent'?0:Number(f['callback-port']||0),mode:f.mode}
}
function keyFile(file,create=false){
 if(create)fs.writeFileSync(file,randomBytes(32).toString('base64url')+'\n',{flag:'wx',mode:0o600});
 const {O_RDONLY,O_NOFOLLOW=0,O_NONBLOCK=0}=fs.constants;
 if(!fs.lstatSync(file).isFile())throw Error();
 const fd=fs.openSync(file,O_RDONLY|O_NOFOLLOW|O_NONBLOCK);
 try{
  const s=fs.fstatSync(fd);
  if(!s.isFile()||s.size>256||s.nlink!==1||process.platform!=='win32'&&
    (s.uid!==process.getuid()||(s.mode&0o077)!==0))throw Error();
  const key=fs.readFileSync(fd,'utf8').trim();
  if(!/^[A-Za-z0-9_-]{32,128}$/.test(key))throw Error();
  return key
 }finally{fs.closeSync(fd)}
}

// 只发送签名和标准化事件。端口为显式配置的数字，回调不使用游戏请求上下文。
function notify(port,key,events,report){
 const payload=JSON.stringify({type:'encounter.bell',id:randomUUID(),sentAt:Date.now(),events});
 const signature=createHmac('sha256',key).update(payload).digest('hex');
 const req=http.request({host:'127.0.0.1',port,path:'/encounter/wake',method:'POST',agent:false,
  headers:{'Content-Type':'application/json','Content-Length':Buffer.byteLength(payload),
    'X-Encounter-Signature':signature}});
 let finished=false;
 const timeout=setTimeout(()=>finish(false),2000);
 function finish(ok){
  if(finished)return;
  finished=true;clearTimeout(timeout);req.destroy();
  if(!ok)report()
 }
 req.once('error',()=>finish(false));
 req.once('response',res=>{res.destroy();finish(res.statusCode>=200&&res.statusCode<300)});
 req.end(payload);
 return ()=>finish(true)
}

// 同一事件只留最新一声，队列中的动静最多保留 30 秒。
const maxAge=30000;
class Bell {
 constructor(send,clock={now:()=>performance.now(),setTimeout,clearTimeout},mode){
  this.send=send;this.clock=clock;this.mode=mode;this.pending=new Map();this.clear()
 }
 clear(){
  this.clock.clearTimeout(this.timer);
  if(typeof this.cancel==='function')this.cancel();
  this.cancel=null;
  this.pending.clear();this.last=-Infinity;this.sequence=0
 }
 prune(){
  const cutoff=this.clock.now()-maxAge;
  for(const [name,row] of this.pending)if(row.at<=cutoff)this.pending.delete(name)
 }
 add(events,seq,partner){
  if(seq!==undefined){
   if(!Number.isSafeInteger(seq)||seq<=this.sequence)return;
   this.sequence=seq
  }
  const keep=names(events,this.mode);
  if(!keep.length)return;
  this.prune();
  const at=this.clock.now();
  if(!this.pending.size)this.first=at;
  for(const name of keep)this.pending.set(name,{seq,at,partner});
  this.plan()
 }
 // 远程游标表示这一批及更早的动静都已被工具查看。
 observedThrough(seq){
  if(!Number.isSafeInteger(seq)||seq<=0)return;
  this.sequence=Math.max(seq,this.sequence);
  for(const [name,row] of this.pending)if(row.seq<=seq)this.pending.delete(name);
  this.plan()
 }
 observed(data,cli=false){
  if(data?.ok&&(data.状态==='已离座'||data.状态==='已退出'||data.身份==='蓝方'))return this.clear();
  if(!data||typeof data.ok!=='boolean')return;
  const steps=Array.isArray(data.步骤)?data.步骤:[];
  for(const row of [...steps,...(data.ok?[data]:[])]){
   if(row?.成功===false)continue;
   // 终端手动「等动静」与门铃各自计数。MCP 订阅回执沿用门铃序号。
   const seq=!cli&&Number.isSafeInteger(row?.批次)&&row.批次>0?row.批次:0;
   const seen=names(row?.动静,this.mode);
   if(seq&&seen.length)this.sequence=Math.max(this.sequence,seq);
   for(const name of seen){
    const pending=this.pending.get(name);
    if(pending&&(!seq||!pending.seq||pending.seq<=seq))this.pending.delete(name)
   }
  }
  this.plan()
 }
 plan(){
  const c=this.clock;
  c.clearTimeout(this.timer);
  this.prune();
  if(!this.pending.size)return;
  const urgent=[...this.pending.keys()].some(n=>priority.has(n)||follow.has(n)||n==='打招呼');
  const at=Math.max(this.first+1300,this.last+(urgent?15000:60000));
  this.timer=c.setTimeout(()=>{
   this.prune();
   if(!this.pending.size)return;
   const events=[...this.pending.keys()];
   const latest=[...this.pending.values()].reduce((a,b)=>a.at>b.at||a.at===b.at&&a.seq>b.seq?a:b);
   this.pending.clear();this.last=c.now();this.cancel=this.send(events,latest.seq,latest.partner)
  },Math.max(0,at-c.now()))
 }
}
// 返回 true 表示这行是门铃，待合并后统一转发。原工具回执逐行透传。
function observe(line,cli,bell){
 let msg;
 try{msg=JSON.parse(line)}catch{return}
 if(cli){
  if(msg?.类型==='动静'){bell.add(msg.动静,msg.序号,msg.搭档);return true}
  bell.observed(msg,true);
  return
 }
 if(msg?.jsonrpc!=='2.0')return;
 if(msg.method==='notifications/encounter/bell'&&!Object.hasOwn(msg,'id')){
  bell.add(msg.params?.events,msg.params?.seq);return true
 }
 if(msg.result?.structuredContent){bell.observed(msg.result.structuredContent);return}
 const text=msg.result?.content?.[0]?.text;
 if(typeof text==='string'){try{bell.observed(JSON.parse(text))}catch{}}
}
function localSender({cli,port},key,write){
 return (events,seq,partner)=>{
  const msg=cli?{类型:'动静',序号:seq,动静:events,搭档:partner}:
   {jsonrpc:'2.0',method:'notifications/encounter/bell',params:{events,seq}};
  write(JSON.stringify(msg));
  if(port)return notify(port,key,events,()=>console.error('本机前端未确认本次唤醒，同游仍可继续。'))
 }
}

function main(){
 let config,key;
 try{config=options(process.argv.slice(2))}catch{console.error(help);process.exitCode=2;return}
 if(config.help){console.log(help);return}
 const {ENCOUNTER_WAKE_KEY_FILE:file,...env}=process.env;
 if(config.make||config.port){
  try{key=keyFile(file,config.make)}
  catch{
   console.error(config.make?'请用 ENCOUNTER_WAKE_KEY_FILE 指定新的私有文件。':'请检查 ENCOUNTER_WAKE_KEY_FILE 指定的私有密钥文件。');
   process.exitCode=2;return
  }
  if(config.make){console.log('唤醒密钥已生成。');return}
 }
 const [entry,...args]=config.child;
 const child=spawn(process.execPath,[path.join(__dirname,entry),...args],{env,windowsHide:true,stdio:['pipe','pipe','ignore']});
 const lines=createInterface({input:child.stdout,crlfDelay:Infinity,terminal:false});
 const write=line=>{if(!process.stdout.write(line+'\n'))lines.pause()};
 const bell=new Bell(localSender(config,key,write),undefined,config.mode);
 let stopped=false;
 function stop(){
  if(stopped)return;
  stopped=true;bell?.clear();process.stdin.unpipe(child.stdin);process.stdin.pause();child.stdin.end();
  const timer=setTimeout(()=>child.kill('SIGTERM'),1800);
  timer.unref()
 }
 lines.on('line',line=>{
  if(!observe(line,config.cli,bell))write(line);
  if(stopped)bell.clear()
 });
 process.stdout.on('drain',()=>lines.resume());
 process.stdout.on('error',stop);child.stdin.on('error',stop);
 process.once('SIGINT',stop);process.once('SIGTERM',stop);
 process.stdin.once('end',stop);process.stdin.pipe(child.stdin);
 child.once('error',()=>{stop();process.exitCode=1});
 child.once('close',code=>{stop();process.exitCode=code??1})
}
if(require.main===module)main();
module.exports={options,keyFile,Bell,observe,notify,modes,names,localSender};
