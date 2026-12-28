#!/usr/bin/env node
'use strict';
// 通用游戏事件输出，标准输出和签名回调使用同一份事件格式。
const https=require('node:https');
const {randomUUID}=require('node:crypto');
const {parseArgs}=require('node:util');
const {createInterface}=require('node:readline');
const {Writable}=require('node:stream');
const {setTimeout:sleep}=require('node:timers/promises');
const {Bell,keyFile,notify,modes}=require('./wake-bridge.cjs');

const usage=`《相遇》远程唤醒 · 海螺响起时提醒搭档
  node remote-wake.cjs
  node remote-wake.cjs --callback-port 18843 [--mode silent|follow|light|free]
默认仅听海螺。档位也可用 ENCOUNTER_MODE 指定。silent 静默，follow 只收呼唤和协作，light 轻量，free 自由。
启动后粘贴个人唤醒凭据。默认逐行输出 JSON 事件，指定回调端口时发送本机签名请求。
可选 --wake-file 私有凭据文件、--all-events 接收全部标准动静。详见《远程唤醒.md》。`;
function options(args,env=process.env){
 const f=parseArgs({args,options:{mode:{type:'string'},'callback-port':{type:'string'},'all-events':{type:'boolean'},
  'wake-file':{type:'string'},help:{type:'boolean'}}}).values;
 if(f.help)return {help:true};
 f.mode??=env.ENCOUNTER_MODE;
 const port=f['callback-port'];
 if(port!==undefined&&(!/^[1-9][0-9]{0,4}$/.test(port)||Number(port)>65535))throw Error();
 if(f['wake-file']===''||f.mode!==undefined&&!modes.includes(f.mode))throw Error();
 return {port:Number(port||0),all:!!(f['all-events']||f.mode),wakeFile:f['wake-file'],...(f.mode?{mode:f.mode}:{})}
}

async function secret(label){
 if(!process.stdin.isTTY||!process.stderr.isTTY)throw Error();
 const mute=new Writable({write(_b,_e,done){done()}});
 const line=createInterface({input:process.stdin,output:mute,terminal:true,historySize:0});
 try{
  process.stderr.write(label+'（输入隐藏，回车确认） ');
  return await new Promise((resolve,reject)=>{
   line.once('SIGINT',()=>reject(Error()));line.once('close',()=>reject(Error()));
   line.question('',resolve)
  })
 }finally{line.close();process.stderr.write('\n')}
}

// 仅向固定 HTTPS 端点提交事件游标。原生 request 不跟随重定向。
function post(key,after,signal){
 const body=JSON.stringify({after});
 return new Promise((resolve,reject)=>{
  const req=https.request({hostname:'consult.azhi-xinxin.cn',path:'/encounter/link/events',
   method:'POST',rejectUnauthorized:true,agent:false,signal,
   headers:{'Content-Type':'application/json','Content-Length':Buffer.byteLength(body),
    Authorization:'Bearer '+key}},res=>{
    const status=res.statusCode;
    if(status!==200){res.destroy();resolve({status});return}
    let n=0;const chunks=[];
    res.on('error',reject);
    res.on('data',chunk=>{
     if((n+=chunk.length)>16384){res.destroy();reject(Error());return}
     chunks.push(chunk)
    });
    res.once('end',()=>{try{resolve({status,data:JSON.parse(Buffer.concat(chunks).toString())})}catch{reject(Error())}})
   });
  req.once('error',reject);req.end(body)
 })
}
function sender({port},localKey,report,write=line=>process.stdout.write(line)){
 if(port)return events=>notify(port,localKey,events,()=>report('本机接收端未确认这次唤醒。'));
 return events=>{write(JSON.stringify({type:'encounter.bell',id:randomUUID(),sentAt:Date.now(),events})+'\n')}
}
async function poll(key,bell,all,signal,report,wait=sleep){
 if(bell.mode==='silent'){bell.clear();return}
 let after=0,delay=1000,overlap=false;
 const pause=ms=>wait(ms,undefined,{signal});
 try{
  while(!signal.aborted){
   let batch;
   try{
    const r=await post(key,after,AbortSignal.any([signal,AbortSignal.timeout(18000)]));
    if(r.status===409){
     // 刚断网时，服务器可能还在等上一条 12 秒的长轮询结束。
     if(overlap){report('本局已有唤醒桥接收动静。');return 409}
     overlap=true;await pause(13000);continue
    }
    if(r.status>=300&&r.status<500&&![408,429].includes(r.status)){
     report('远程唤醒已停止。请检查本局唤醒凭据和连接。');return r.status
    }
    batch=r.data;
    if(r.status!==200||!Number.isSafeInteger(batch?.seq)||batch.seq<after||!Array.isArray(batch.events)||
     batch.observed!==undefined&&(!Number.isSafeInteger(batch.observed)||batch.observed<0||batch.observed>batch.seq))throw Error()
   }catch{
    if(signal.aborted)return;
    if(delay===1000)report('正在重连门铃…');
    await pause(delay);delay=Math.min(30000,delay*2);continue
   }
   if(delay>1000)report('门铃已恢复。');
   delay=1000;overlap=false;
   if(batch.observed)bell.observedThrough(batch.observed);
   if(batch.seq>after){
    after=batch.seq;
    const names=all?batch.events:batch.events.filter(e=>e==='海螺');
    if(names.length)bell.add(names,after)
   }
   await pause(batch.events.length?250:750)
  }
 }catch(e){if(!signal.aborted)throw e}
 finally{bell.clear()}
}
async function main(){
 let config,key,localKey;
 try{config=options(process.argv.slice(2))}catch{console.error(usage);process.exitCode=2;return}
 if(config.help){console.log(usage);return}
 const report=msg=>console.error(msg);
 if(config.mode==='silent'){report('已选择静默，仅通过游戏工具查看动静。');return}
 try{
  key=config.wakeFile?keyFile(config.wakeFile):(await secret('粘贴游戏页「复制唤醒凭据」的内容')).trim();
  if(!/^[-A-Za-z0-9_]{43}$/.test(key))throw Error()
 }catch{report('请在交互终端粘贴个人唤醒凭据，或用 --wake-file 指定私有文件。');process.exitCode=2;return}
 if(config.port){
  try{localKey=keyFile(process.env.ENCOUNTER_WAKE_KEY_FILE);if(localKey===key)throw Error()}
  catch{report('请用 ENCOUNTER_WAKE_KEY_FILE 指定独立的本机签名密钥。');process.exitCode=2;return}
 }
 const controller=new AbortController(),stop=()=>controller.abort();
 process.once('SIGINT',stop);process.once('SIGTERM',stop);
 process.stdout.once('error',stop);
 const bell=new Bell(sender(config,localKey,report),undefined,config.mode);
 report('正在等'+(config.mode==='follow'?'呼唤和协作':config.all?'同游动静':'海螺')+'，按 Ctrl+C 结束。');
 const status=await poll(key,bell,config.all,controller.signal,report);
 if(status&&status!==410)process.exitCode=1
}
if(require.main===module)main().catch(()=>{console.error('唤醒桥已停止，请检查连接。');process.exitCode=1});
module.exports={options,sender,poll};
