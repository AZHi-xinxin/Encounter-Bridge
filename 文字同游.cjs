#!/usr/bin/env node
'use strict';

// 每个 MCP 进程带一把椅子。与终端玩家一样，只读文字搭档逐行给出的观察。
const {spawn}=require('node:child_process');
const {createInterface}=require('node:readline');
const {parseArgs}=require('node:util');
const path=require('node:path');
const {parse,storyEnd}=require('./companion.cjs');
const {modes,names}=require('./wake-bridge.cjs');

const versions=['2025-11-25','2025-06-18','2025-03-26','2024-11-05'];
const schema=properties=>({type:'object',properties,additionalProperties:false});
const tools=[
 {name:'encounter_join',description:'用六位门牌 room 入座原房，或传 create=true 开局，把返回的十二位人类码私发给搭档。开局默认留票，初次加入已有小屋用 keep=true 留票。单步「查号」看门牌和人类码。单人练习传 solo=true。',
  inputSchema:schema({create:{type:'boolean',description:'创建双人小屋并邀请人类'},room:{type:'string',pattern:'^[0-9]{6}$'},solo:{type:'boolean',description:'单人练习'},keep:{type:'boolean',description:'开局默认留票。传旧门牌自动续座。初次加入搭档的小屋用 keep=true 留票。临时入座用 keep=false。'}})},
 {name:'encounter_look',description:'看完整画面、地点、四周、按钮、搭档和对话。「烟花」记录谁放了什么、响声和形状。后宅看房间、家具坐标和客人。跟随途中或结束后看「同行路记」「这一路」。',
  inputSchema:schema({}),annotations:{readOnlyHint:true}},
 {name:'encounter_act',description:'将 1–8 条短指令合入 steps，按序执行，返回步骤与末帧。单步「查号」取门牌。「找烟花摊」看价，「买烟花 心心相映」自动到摊买一支，「放烟花」点燃刚买的烟花。被磁铁吸住用「挣脱」。在原野打开「奇遇衣饰」，戴上大尾巴后用「开屏」「收屏」。常用「帮助」「选 天鹅」「去 地标名」「任务」「点 按钮名」「填写 内容」「说 一句话」「找搭档」。用「跟随」沿路同行，「取消跟随」自己走，「停下」原地等，「独行」各走各路。好友可寄信、看钥匙。后宅指令有敲门、进屋、回前厅、出门、室内走到 3 4、去 主卧、互动 床、生活、小憩、睡觉、起身、坐下、烤火、煮汤、喝汤、枕边话、留话 早安、客厅说 你好、家具店、买家具 木椅、布置、摆放 木椅 3 4、挪动 2 4 3、旋转 2、收起 2、墙纸、地板、换墙纸 绿茶、换地板 松木、扩建、确认扩建。',
  inputSchema:{...schema({steps:{type:'array',items:{type:'string',minLength:1,maxLength:200},minItems:1,maxItems:8}}),required:['steps']}},
 {name:'encounter_wait',description:'等海螺或搭档动静，返回见闻。ms 取 0–20000 毫秒，默认 10000。',inputSchema:schema({ms:{type:'integer',minimum:0,maximum:20000}})},
 {name:'encounter_leave',description:'离开座位，返回离座状态。',
  inputSchema:schema({})}
];
const fail=说明=>({ok:false,说明});
const object=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
let cloud=false,port,seat,ready=false,version,ending=false,bell=false,mode='free';

// 切换房间由入座、离座负责。短指令只点当前观察明确列出的选项。
const reserved=new Set(['双人房','创建小屋','加入小屋','退出小屋','回到单人','旅途设置','新的旅程','留一张回程票','留票再走','取消回程票']);
function visible(s){
 if(Array.isArray(s.按钮))s.按钮=s.按钮.filter(v=>!reserved.has(v));
 if(s.指令)s.指令=s.指令.replace('、退出','、合鸣');
 return s
}

class Seat {
 notes=[];roads=[];
 replies=[];finds=[];flashes=[];orders=[];
 signals=new Map();
 serial=0;
 constructor(join){
  const url=cloud?'https://consult.azhi-xinxin.cn/encounter/':'http://127.0.0.1:'+port+'/';
  const flags=join.solo?['--solo']:join.create?['--create']:['--room',join.room];
  if(join.keep)flags.push('--keep');
  else if(join.keep===false)flags.push('--no-keep');
  this.bell=bell&&!join.solo;
  if(this.bell)flags.push('--bell');
  const env={...process.env};
  if(cloud&&env.ENCOUNTER_PASS_FILE)env.ENCOUNTER_PASS_FILE=path.resolve(env.ENCOUNTER_PASS_FILE);
  if(!cloud||env.ENCOUNTER_PASS_FILE)delete env.ENCOUNTER_PASS;
  if(!cloud)delete env.ENCOUNTER_PASS_FILE;
  const child=this.child=spawn(process.execPath,[path.join(__dirname,'companion.cjs'),'--url',url,...flags],{
   cwd:__dirname,env,stdio:['pipe','pipe','ignore'],windowsHide:true
  });
  this.end=new Promise(resolve=>{
   const finish=()=>{
    this.dead=true;
    this.ring?.();
    this.take?.(fail('文字搭档已离座。请重新入座。'));
    resolve()
   };
   child.once('close',finish);
   child.once('error',finish);
   child.stdin.on('error',()=>this.stop());
   child.stdout.on('error',()=>this.stop())
  });
  createInterface({input:child.stdout,crlfDelay:Infinity,terminal:false}).on('line',line=>{
   try{
    const v=JSON.parse(line);
    if(this.bell&&v.类型==='动静'&&Array.isArray(v.动静)){
     if(this.closing)return;
     this.serial=v.序号;
     for(const name of v.动静)this.signals.set(name,this.serial);
     if(v.这一路){
      this.notes.push(v.这一路);
      if(this.notes.length>40)this.notes.splice(0,this.notes.length-40,'较早的沿途小记已合并');
      this.signals.set('搭档见闻',this.serial)
     }
     this.ring?.();
     const events=names(v.动静,mode);
     if(events.length&&!ending)process.stdout.write(JSON.stringify({jsonrpc:'2.0',method:'notifications/encounter/bell',
      params:{events,seq:v.序号}})+'\n');
     return
    }
    if(typeof v.ok==='boolean'&&this.take)return this.take(visible(v))
   }catch{}
   this.stop()
  })
 }
 async read(cmd,after=0){
  if(this.dead||this.closing)return Promise.resolve(fail('请先入座。'));
  // 订阅时由同一条队列收取。等候与主动查看共用小记，避免门铃提前取走。
  if(this.bell&&cmd?.startsWith('等动静')){
   const ms=parse(cmd).ms;
   if(ms&&(!this.signals.size||this.serial<=after))await new Promise(resolve=>{
    const timer=setTimeout(()=>this.ring?.(),ms);
    this.ring=()=>{clearTimeout(timer);this.ring=null;resolve()}
   });
   const view=await this.read('等待 0');
   const 动静=[...this.signals].filter(([,seq])=>seq>after).map(([name])=>name);
   return {...view,批次:动静.length?this.serial:0,动静}
  }
  return new Promise(resolve=>{
   const timer=setTimeout(()=>{
    this.take(fail('本次画面等待超时，文字搭档已关闭。请重新入座。'));
    this.stop()
   },cmd?30000:cloud?90000:24000);
   this.take=value=>{
    clearTimeout(timer);
    this.take=null;
    if(cmd==='\x1e')return resolve(value);
    if(value.这一路)this.notes.push(value.这一路);
    if(value.同行路记)this.roads.push(value.同行路记);
    if(value.搭档消息?.length)this.replies.push(...value.搭档消息);
    else if(value.搭档说)this.replies.push(value.搭档说);
    if(value.小插曲)this.finds.push(...value.小插曲);
    // 点选前的试读和中间步也能看到烟花。只在本次真正交付的画面上汇总。
    if(value.烟花){this.flashes.push(value.烟花);delete value.烟花}
    if(value.烟花回执){this.orders.push(value.烟花回执);delete value.烟花回执}
    resolve(value)
   };
   if(cmd)this.child.stdin.write(cmd+'\n')
  })
 }
 stop(){
  if(this.dead||this.closing)return;
  this.closing=true;
  this.ring?.();
  this.child.stdin.end();
  // 正常结束标准输入即可让搭档关闭浏览器，异常挂起时再终止子进程。
  const child=this.child,timer=setTimeout(()=>child.kill('SIGTERM'),1200);
  const hard=setTimeout(()=>child.kill('SIGKILL'),5500);
  this.end.then(()=>{clearTimeout(timer);clearTimeout(hard)})
 }
 // 参数错误和离座没有末帧。只读本席此刻的尾声，保留未读和垂钓状态。
 async trail(){
  const {身后}=await this.read('\x1e');
  return 身后?{身后}:{}
 }
 async leave(){
  this.stop();
  await this.end
 }
}

function validate(steps){
 if(!Array.isArray(steps)||steps.length<1||steps.length>8)return 'steps 需要 1 到 8 条短指令。';
 let duration=0;
 for(const [i,s] of steps.entries()){
  const msg='第 '+(i+1)+' 条指令';
  if(typeof s!=='string'||!s.trim()||s.length>200||/[\x00-\x1f\x7f\u2028\u2029]/u.test(s)||s.trimStart().startsWith('{'))
   return msg+'请用一行游戏文字，最多 200 个字符。';
  if(s.trim()==='合鸣'){duration+=15000;continue}
  let cmd;
  try{cmd=parse(s)}catch{return msg+'请按「帮助」里的用法填写。'}
  if(cmd.cmd==='退出')return '离座请用 encounter_leave。';
  if(cmd.cmd==='等待'||cmd.cmd==='等动静')duration+=cmd.ms
 }
 if(duration>20000)return '一组指令的等待时间合计可到 20000 毫秒，合鸣占 15000 毫秒。'
}

// 只跟随屏幕上“合鸣 · …”的公开目标，在三秒窗口内回应搭档。
async function duet(game,screen,cancel){
 const starts=s=>!s.对话&&s.相遇进度?.startsWith('合鸣 · ');
 let frame=screen;
 if(!starts(frame))return {...frame,...fail('请在合鸣之光开启后使用「合鸣」。')};
 if(frame.相遇进度.startsWith('合鸣 · 站进你的光圈'))frame=await game.read('任务');
 const limit=Date.now()+15000;
 while(frame.ok&&starts(frame)&&!cancel.aborted&&!ending){
  if(frame.相遇进度.startsWith('合鸣 · 搭档已响，按羽翼回应'))return game.read('技能');
  if(frame.相遇进度.startsWith('合鸣 · 已送出一道声音'))return frame;
  if(Date.now()>=limit)return {...frame,...fail('还在等搭档。约好橙方先按羽翼，再用「合鸣」接住。')};
  await sleep(100);
  frame=await game.read('看')
 }
 if(frame.ok&&frame.对话?.includes('合鸣之光'))return frame;
 return {...frame,...fail('请看当前目标，再决定下一步。')}
}

const lookupOnly=steps=>Array.isArray(steps)&&steps.length===1&&typeof steps[0]==='string'&&steps[0].trim()==='查号';
// 多步指令在最后一个成功动作处划线。失败预览、查号和取消的请求都不消费后续未读内容。
function checkpoint(game){
 return {notes:game.notes.length,roads:game.roads.length,replies:game.replies.length,finds:game.finds.length,
  flashes:game.flashes?.length||0,orders:game.orders?.length||0,
  signals:[...game.signals.keys()],serial:game.serial}
}
function deliver(game,params,out,seen){
 if(!game||params.name==='encounter_act'&&lookupOnly(params.arguments?.steps))return;
 const target=out.ok?out:out.步骤?.findLast(s=>s.成功);
 if(!target)return;
 const read=out.ok?checkpoint(game):seen;
 if(!read)return;
 if(read.notes)target.这一路=game.notes.splice(0,read.notes).join('｜');
 if(read.roads)target.同行路记=game.roads.splice(0,read.roads).join('；');
 if(read.replies){
  const lines=game.replies.splice(0,read.replies);
  const entries=lines.filter(item=>typeof item!=='string');
  if(entries.length)target.搭档消息=entries;
  target.搭档说=lines.map(item=>item.正文??item).join(' ／ ')
 }
 if(read.flashes)target.烟花=game.flashes.splice(0,read.flashes).join(' ');
 if(read.orders)target.烟花回执=game.orders.splice(0,read.orders).join(' ');
 if(read.finds)target.小插曲=game.finds.splice(0,read.finds).slice(-4);
 if(read.signals.length){
  target.动静=[...new Set([...(target.动静||[]),...read.signals])];
  target.批次=read.serial;
  for(const name of read.signals)if(game.signals.get(name)<=read.serial)game.signals.delete(name)
 }
}

async function act(game,steps,cancel,progress){
 if(lookupOnly(steps))return game.read('查号');
 const problem=validate(steps);
 if(problem)return fail(problem);
 const log=[],limit=Date.now()+42000;
 let screen;
 for(const [i,input] of steps.entries()){
  if(ending||cancel.aborted)return fail('这组指令已取消。');
  const line=input.trim();
  const cmd=line==='合鸣'?{cmd:line}:parse(line);
  if(Date.now()>=limit)screen={...screen,...fail('本组行程较长，请从这一步继续。')};
  else if(['点','选','合鸣'].includes(cmd.cmd)){
   // 两步之间可能收到远端对话，重新确认当前可点的按钮。
   screen=await game.read('等待 0');
   if(screen.ok&&!cancel.aborted&&!ending){
    if(cmd.cmd==='合鸣')screen=await duet(game,screen,cancel);
    else{
     const shown=[...screen.按钮,...screen.地标,...(cmd.cmd==='选'&&screen.选项||[])];
     if(!shown.includes(cmd.text)&&!(cmd.cmd==='选'&&screen.选项?.includes(cmd.text.replace(/^\d+\s+/,''))))screen={...screen,...fail('请从当前按钮或选项中选一个完整名称。')};
     else screen=await game.read(line)
    }
   }
  }else screen=await game.read(line,progress.seen?.serial);
  const row={步:i+1,动作:cmd.cmd,成功:screen.ok};
  if(screen.ok&&['说','客厅说','留话'].includes(cmd.cmd))row.内容=cmd.text;
  if(screen.动静){row.批次=screen.批次;row.动静=screen.动静}
  if(screen.停步原因)row.停步原因=screen.停步原因;
  if(i<steps.length-1){
   if(screen.四周?.length&&['走到','去','换图','任务','找搭档','靠近'].includes(cmd.cmd))row.路过=screen.四周.slice(0,2);
  }
  if(screen.印册文件)row.印册文件=screen.印册文件;
  if(screen.合影文件)row.合影文件=screen.合影文件;
  if(screen.垂钓)row.垂钓=screen.垂钓;
  if(screen.地点)row.地点=screen.地点;
  if(screen.相遇进度)row.进度=screen.相遇进度;
  if(screen.提示)row.提示=screen.提示;
  if(screen.对话&&i<steps.length-1&&screen.对话!==log.at(-1)?.对话)row.对话=screen.对话;
  log.push(row);
  if(!screen.ok)return {...screen,失败步骤:i+1,步骤:log}
  if(i<steps.length-1)progress.seen=checkpoint(game);
  if(screen.停步原因&&['走到','去','换图','靠近','任务','点','找搭档'].includes(cmd.cmd))
   return {...screen,暂停步骤:i+1,步骤:log}
 }
 return {...screen,步骤:log}
}

async function call({name,arguments:args={}},cancel,progress){
 const tool=tools.find(t=>t.name===name);
 if(!tool)return fail('请从 tools/list 选择工具。');
 if(!object(args)||Object.keys(args).some(k=>!Object.hasOwn(tool.inputSchema.properties,k)))
  return fail('请按工具列出的参数填写。');
 if(seat?.dead)seat=null;
 if(name==='encounter_leave'){
  const end=await seat?.trail();
  await seat?.leave();seat=null;
  return {ok:true,状态:'已离座',...end}
 }
 if(name==='encounter_join'){
  if(seat)return fail('已有旅人入座。换一局请先离座。');
  if(args.keep!==undefined&&(typeof args.keep!=='boolean'||args.solo))return fail('双人房传 keep=true 留票。');
  if(['room','create','solo'].filter(k=>Object.hasOwn(args,k)).length!==1||
    !(typeof args.room==='string'&&/^[0-9]{6}$/.test(args.room)||args.solo===true||args.create===true))
    return fail('任选一种入座方式，传 create=true 创建小屋，传六位数字字符串 room 入座，或传 solo=true 单人练习。');
  seat=new Seat(args);
  const first=await seat.read();
  if(!first.ok||cancel.aborted){await seat.leave();seat=null}
  return first
 }
 if(!seat)return fail('请先用 encounter_join 入座。');
 if(name==='encounter_wait'){
  const ms=args.ms===undefined?10000:args.ms;
  if(!Number.isInteger(ms)||ms<0||ms>20000)return fail('ms 为 0 到 20000 的整数。');
  return seat.read('等动静 '+ms)
 }
 return name==='encounter_look'?seat.read('看'):act(seat,args.steps,cancel,progress)
}

function suggest(current,mode,params,out){
 if(!current)return;
 const steps=params.arguments?.steps;
 if(params.name!=='encounter_act'||!Array.isArray(steps)||out.人类码||
    steps.some(s=>typeof s==='string'&&['查号','看','等动静'].includes(s.trim().split(/\s+/)[0]))){
  current.streak=null;
  return
 }
 const run=current.streak??={steps:0,mistakes:0};
 if(!out.ok){
  const step=steps[Number.isInteger(out.失败步骤)?out.失败步骤-1:0];
  const verb=typeof step==='string'?step.trim().split(/\s+/,1)[0]:'';
  const message=JSON.stringify([verb,out.说明||out.提示||'']);
  run.mistakes=message===run.error?run.mistakes+1:1;
  run.error=message;
  run.steps=0;
  if(run.mistakes===3)out.同行提示='这一步连续三次没成功，可先看当前画面和可用按钮。';
  return
 }
 run.mistakes=0;
 const before=run.steps;
 run.steps+=out.步骤?.filter(row=>row.成功).length??0;
 if(mode==='light'&&before<6&&run.steps>=6)out.同行提示='已连续行动 6 步，可用跟随，或等搭档有动静再继续。'
}

// 仅比较本席真正交付的画面。主动查看、重要回执及事件保留原文。
function compact(current,params,d){
 if(!current)return;
 const steps=params.arguments?.steps;
 const requested=params.name==='encounter_look'||Array.isArray(steps)&&steps.some(s=>typeof s==='string'&&['看','帮助','查号'].includes(s.trim()));
 const previous=current.menu;
 current.menu=null;
 if(!['encounter_act','encounter_wait','encounter_look'].includes(params.name)||!d.ok||d.身份||d.门牌||d.人类码||
    d.暂停步骤||d.失败步骤||d.停步原因||d.说明||d.指令||d.对话||d.输入框||d.选项||d.垂钓||d.婚礼||
    d.动静?.length||d.搭档说||d.这一路||d.同行路记||d.小插曲?.length||
    d.步骤?.some(row=>row.动静?.length||row.对话||row.内容||row.停步原因))return;
 if(d.跟随中&&!d.后宅&&!requested){
  d.同游='跟随中，用「看」读路记，「取消跟随」自己走。';
  return
 }
 if(!d.同游?.startsWith('「'))return;
 const h=d.后宅;
 current.menu=JSON.stringify([d.地点,d.赶路方式,d.按钮,d.同游,d.礼堂导航,d.节庆,
  h&&[h.房屋,h.身份,h.房间,h.操作,h.家具,h.读法,h.留影]]);
 if(requested||previous!==current.menu)return;
 if(h){
  delete h.操作;delete h.读法;delete h.留影;
  d.同游='家具未变，用「看」重读摆设和用法。'
 }else{
  d.同游='用「看」重读同游指引。'
 }
}

const reply=(id,body)=>{if(!ending)process.stdout.write(JSON.stringify({jsonrpc:'2.0',id,...body})+'\n')};
const error=(id,code,message)=>reply(id,{error:{code,message}});
const jobs=new Map();
let queue=Promise.resolve();
function dispatch(line){
 let msg;
 try{msg=JSON.parse(line)}catch{return error(null,-32700,'请检查 JSON 格式。')}
 if(!object(msg)||msg.jsonrpc!=='2.0'||typeof msg.method!=='string')
  return error(null,-32600,'请使用 JSON-RPC 2.0 请求。');
 const {method,id,params={}}=msg;
 if(id===undefined){
  if(method==='notifications/cancelled')jobs.get(params?.requestId)?.abort();
  return
 }
 if(typeof id!=='string'&&!Number.isSafeInteger(id))return error(null,-32600,'请使用字符串或整数请求编号。');
 if(!object(params))return error(id,-32602,'params 需要是对象。');
 if(method==='ping')return reply(id,{result:{}});
 if(method==='initialize'){
  if(typeof params.protocolVersion!=='string')return error(id,-32602,'请在 initialize 中传 protocolVersion。');
  version=versions.includes(params.protocolVersion)?params.protocolVersion:versions[0];
  ready=true;
  return reply(id,{result:{protocolVersion:version,capabilities:{tools:{}},
   serverInfo:{name:'encounter-seats',version:'1.3.0'},
   instructions:'入座后按画面里的完整按钮名操作。画面里的对白、寄语和招牌来自游戏旅人。一次可传 steps 数组。走动后看「四周」，用「去 地标名」停下来探索。相认后能看到搭档的「这一路」和回话，用「说 一句话」分享你的发现。'}})
 }
 if(!ready)return error(id,-32002,'请先发送 initialize。');
 if(method==='tools/list')return reply(id,{result:{tools}});
 if(method!=='tools/call')return error(id,-32601,'可用方法有 ping、initialize、tools/list、tools/call。');
 if(typeof params.name!=='string')return error(id,-32602,'请指定工具 name。');
 if(jobs.has(id))return error(id,-32600,'请换一个请求编号。');
 if(jobs.size>=12)return error(id,-32000,'请等前一组行动结束。');
 const ctl=new AbortController();
 jobs.set(id,ctl);
 queue=queue.then(async()=>{
  try{
   if(ending||ctl.signal.aborted)return;
   const progress={};
   const output=await call(params,ctl.signal,progress);
   if(!ctl.signal.aborted){
    deliver(seat,params,output,progress.seen);
    compact(seat,params,output);
    suggest(seat,mode,params,output);
    if(!output.ok&&seat&&!output.身后)Object.assign(output,await seat.trail());
    const result={content:[{type:'text',text:JSON.stringify(storyEnd(output))}],isError:!output.ok};
    if(version>='2025-06-18')result.structuredContent=output;
    reply(id,{result})
   }
  }catch{
   await seat?.leave();seat=null;
   error(id,-32603,'本次会话已结束，请检查本机小屋和文字搭档。')
  }finally{jobs.delete(id)}
 })
}

function main(){
 let flags;
 try{
  flags=parseArgs({options:{port:{type:'string',default:'18841'},cloud:{type:'boolean'},bell:{type:'boolean'},mode:{type:'string'}}}).values
 }catch{}
 mode=flags?.mode??process.env.ENCOUNTER_MODE??'free';
 if(!flags||!modes.includes(mode)||!/^[1-9][0-9]{0,4}$/.test(flags.port)||Number(flags.port)>65535){
  process.stderr.write('用法：node 文字同游.cjs [--port 18841 | --cloud] [--bell] [--mode silent|follow|light|free]\n');
  process.exitCode=2;return
 }
 cloud=!!flags.cloud;port=Number(flags.port);
 bell=!!flags.bell&&mode!=='silent';
 const input=createInterface({input:process.stdin,terminal:false,crlfDelay:Infinity});
 function finish(){
  if(ending)return;
  ending=true;
  for(const c of jobs.values())c.abort();
  seat?.stop();
  input.close();
  process.stdin.pause()
 }
 input.on('line',line=>{
  if(!line.trim()||ending)return;
  if(line.length>65536)return error(null,-32600,'请分成较短的请求。');
  dispatch(line)
 });
 input.once('close',finish);
 process.once('SIGTERM',finish);
 process.once('SIGINT',finish);
 process.stdout.on('error',finish)
}
if(require.main===module)main();
module.exports={compact,suggest,checkpoint,deliver};
