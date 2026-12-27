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

const help='node wake-bridge.cjs [--cloud | --port 18841] [--room 123456 [--keep]] [--callback-port 18843]\n'+
 '用 ENCOUNTER_WAKE_KEY_FILE 指定独立密钥文件，首次运行 node wake-bridge.cjs --make-key。';
const priority=new Set(['海螺','新对白','邀约','被钓起','协作','搭档回来']);
const allowed=new Set([...priority,'搭档换区','搭档赶路','搭档见闻','搭档出发','搭档停步','搭档继续','看见','靠近']);
function names(raw){return Array.isArray(raw)?[...new Set(raw.filter(n=>allowed.has(n)))]:[]}
function options(args){
 const f=parseArgs({args,options:{cloud:{type:'boolean'},port:{type:'string'},room:{type:'string'},
  keep:{type:'boolean'},bell:{type:'boolean'},'callback-port':{type:'string'},'make-key':{type:'boolean'},help:{type:'boolean'}}}).values;
 if(f.help)return {help:true};
 if(f['make-key']&&args.length===1)return {make:true};
 const port=p=>p===undefined||/^[1-9]\d{0,4}$/.test(p)&&Number(p)<=65535;
 if(f['make-key']||!port(f.port)||!port(f['callback-port'])||f.cloud&&f.port||f.keep&&!f.room||
   f.room!==undefined&&!/^\d{6}$/.test(f.room))throw Error();
 const cli=!!f.room;
 const child=[cli?'companion.cjs':'文字同游.cjs','--bell'];
 if(f.cloud)child.push('--cloud');
 if(f.port)child.push(...(cli?['--url','http://127.0.0.1:'+f.port+'/']:['--port',f.port]));
 if(cli)child.push('--room',f.room);
 if(f.keep)child.push('--keep');
 return {cli,child,port:Number(f['callback-port']||0)}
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

// 合并窗口从第一声算起。已被工具取走的动静不再启动新一轮。
class Bell {
 constructor(send,clock={now:()=>performance.now(),setTimeout,clearTimeout}){
  this.send=send;this.clock=clock;this.pending=new Set();this.clear()
 }
 clear(){
  this.clock.clearTimeout(this.timer);
  this.cancel?.();this.cancel=null;
  this.pending.clear();this.last=-Infinity;this.sequence=0
 }
 add(events,seq){
  if(Number.isSafeInteger(seq)&&seq>0){
   if(seq<=this.sequence)return;
   this.sequence=seq
  }
  if(!this.pending.size)this.first=this.clock.now();
  for(const event of names(events))this.pending.add(event);
  this.plan()
 }
 observed(data){
  if(!data?.ok)return;
  if(data.状态==='已离座'||data.状态==='已退出'||data.身份==='蓝方')return this.clear();
  if(!this.pending.size)return;
  for(const row of [data,...(Array.isArray(data.步骤)?data.步骤:[])])
   for(const name of names(row?.动静))this.pending.delete(name);
  this.plan()
 }
 plan(){
  const c=this.clock;
  c.clearTimeout(this.timer);
  if(!this.pending.size)return;
  const cooldown=[...this.pending].some(n=>priority.has(n))?15000:60000;
  const at=Math.max(this.first+1300,this.last+cooldown);
  this.timer=c.setTimeout(()=>{
   const events=[...this.pending];
   this.pending.clear();this.last=c.now();this.cancel=this.send(events)
  },Math.max(0,at-c.now()))
 }
}
function observe(line,cli,bell){
 let msg;
 try{msg=JSON.parse(line)}catch{return}
 if(cli){
  if(msg?.类型==='动静')bell.add(msg.动静,msg.序号);
  else bell.observed(msg);
  return
 }
 if(msg?.jsonrpc!=='2.0')return;
 if(msg.method==='notifications/encounter/bell'&&!Object.hasOwn(msg,'id'))return bell.add(msg.params?.events);
 if(msg.result?.structuredContent)return bell.observed(msg.result.structuredContent);
 const text=msg.result?.content?.[0]?.text;
 if(typeof text==='string'){try{bell.observed(JSON.parse(text))}catch{}}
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
 const bell=config.port?new Bell(events=>notify(config.port,key,events,()=>{
  console.error('本机前端未确认本次唤醒，同游仍可继续。')
 })):null;
 const lines=createInterface({input:child.stdout,crlfDelay:Infinity,terminal:false});
 let stopped=false;
 function stop(){
  if(stopped)return;
  stopped=true;bell?.clear();process.stdin.unpipe(child.stdin);process.stdin.pause();child.stdin.end();
  const timer=setTimeout(()=>child.kill('SIGTERM'),1800);
  timer.unref()
 }
 lines.on('line',line=>{
  if(bell&&!stopped)observe(line,config.cli,bell);
  if(!process.stdout.write(line+'\n'))lines.pause()
 });
 process.stdout.on('drain',()=>lines.resume());
 process.stdout.on('error',stop);child.stdin.on('error',stop);
 process.once('SIGINT',stop);process.once('SIGTERM',stop);
 process.stdin.once('end',stop);process.stdin.pipe(child.stdin);
 child.once('error',()=>{stop();process.exitCode=1});
 child.once('close',code=>{stop();process.exitCode=code??1})
}
if(require.main===module)main();
module.exports={options,keyFile,Bell,observe,notify};
