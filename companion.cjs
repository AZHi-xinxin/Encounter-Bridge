#!/usr/bin/env node
'use strict';

const { parseArgs } = require('node:util');
const { createInterface } = require('node:readline');
const help = 'node companion.cjs ((--create [--no-keep] | --room 123456 [--keep | --no-keep]) [--bell] | --solo) [--cloud | --url http://127.0.0.1:18841/]';
const {commands,Notice,parse,onPage,listenForPartner,pollBell}=require('./web/companion-controls.js');
const cloudURL='https://consult.azhi-xinxin.cn/encounter/';
const validURL=value=>value===cloudURL||/^http:\/\/(?:127\.0\.0\.1|localhost)(?::[1-9]\d{0,4})?\/?$/.test(value)&&URL.canParse(value);

function options(args) {
  let flags;
  try {
    ({values: flags} = parseArgs({args, options:{
      room:{type:'string'}, create:{type:'boolean'}, solo:{type:'boolean'}, help:{type:'boolean'},bell:{type:'boolean'},keep:{type:'boolean'},
      cloud:{type:'boolean'},url:{type:'string'},'no-keep':{type:'boolean'}
    }}));
  } catch { throw new Notice(help); }
  if (flags.help) return flags;
  if (flags['no-keep']&&(!(flags.create||flags.room)||flags.keep))throw new Notice(help);
  if (flags.create)flags.keep=!flags['no-keep'];
  if (flags.cloud && flags.url && flags.url!==cloudURL) throw new Notice(help);
  flags.url ??= flags.cloud ? cloudURL : 'http://127.0.0.1:18841/';
  if (flags.solo && flags.keep) throw new Notice('用 --room 指定要留票的小屋。');
  if (flags.solo && flags.bell) throw new Notice('用 --room 指定一起玩的双人房。');
  if ([flags.solo,flags.create,flags.room!==undefined].filter(Boolean).length!==1||
      flags.room!==undefined&&!/^\d{6}$/.test(flags.room)) throw new Notice(help);
  if(!validURL(flags.url))throw new Notice('请选择本机小屋或 '+cloudURL);
  return flags;
}

async function settle(page) {
  // 先让寻路和过场跑起来，再等脚步停下。面板打开时玩家可继续输入。
  await page.waitForTimeout(180);
  // 跨区赴约会连续步行数分钟，已经上路就交还控制权。到店会有新的停步事件。
  if(await page.evaluate(()=>{
    if(window.Footsteps?.following())return true;
    const a=window.Roam?.pin();
    return (a?.invited||a?.guest)&&(a.map!==p.map||a.zone!==p.zone)&&!modal.open&&
      (shift||(p.zone?Roam.walking():moving||route.length>0))
  }))return;
  try {
    await page.waitForFunction(() => !!document.querySelector('#panel[open]') ||
      (!document.querySelector('#curtain.on') && !window.encounterInbox?.seeking() &&
        (window.Roam?.active() ? !window.Roam.walking() : !document.querySelector('#you.walking'))),
      null, {timeout:25000});
  } catch (err) {
    if (err.name !== 'TimeoutError') throw err;
    if(await page.evaluate(()=>(window.Roam?.pin()?.invited||window.Roam?.pin()?.guest)&&
      (shift||(p.zone?Roam.walking():moving||route.length>0))))return;
    return '还在赶路，稍后用「看」确认位置。';
  }
  await page.waitForTimeout(170);
}

async function entryPass(){
  const file=process.env.ENCOUNTER_PASS_FILE;
  let value=process.env.ENCOUNTER_PASS?.trim();
  if(file){
    try{value=(await require('node:fs/promises').readFile(file,'utf8')).trim()}
    catch{throw new Notice('请在本机检查 ENCOUNTER_PASS_FILE 的文件路径和读取权限。')}
  }else if(!value)return;
  if(!/^(?:\d{10}|[A-Za-z0-9_-]{16,128})$/.test(value))
    throw new Notice('请在本机核对入场码，填写十位内测口令或完整邀请码。');
  return value;
}

async function openGame(browser, flags, persistent=null, onCreate=null) {
  if(!validURL(flags.url))throw new Notice('请选择本机小屋或 '+cloudURL);
  const url = new URL(flags.url),cloud=flags.url===cloudURL;
  const pass=cloud?await entryPass():null;
  const context = persistent || await browser.newContext({viewport:{width:1600,height:900},
    serviceWorkers:'block', locale:'zh-CN', acceptDownloads:false});
  await context.route('**/*', async route => {
    const target = new URL(route.request().url());
    if(target.origin!==url.origin||cloud&&(!target.pathname.startsWith(url.pathname)||/%2f|%5c/i.test(target.pathname)))
      return route.abort();
    if(!cloud)return route.continue();
    // continue 会自行跟随跳转，云端逐个校验目录，让浏览器只拿到站内响应。
    let response;
    try{
      response=await route.fetch({maxRedirects:0,timeout:45000});
      if(response.status()>=300&&response.status()<400&&response.status()!==304)return await route.abort();
      await route.fulfill({response})
    }catch{await route.abort().catch(()=>{})}
    finally{await response?.dispose()}
  });
  await context.routeWebSocket('**/*', peer => peer.close());
  if(pass){
    const response=await context.request.post(new URL('api/pass',url).href,{
      data:{pass},maxRedirects:0,timeout:18000
    }).catch(()=>null);
    if(response?.status()===401)throw new Notice('请在本机核对本次入场使用的口令或邀请码。');
    if(!response?.ok())throw new Notice('暂时未能核对入场码，请稍后再试。');
  }
  // 源站脚本初始化时就会清理过期的普通票，保留旧版本地蓝方票以便向服务端核实。
  if(persistent&&flags.room)await context.addInitScript(()=>{window.returnByTicket=true});
  const page = await context.newPage();
  const response = await page.goto(url.href,{timeout:cloud?60000:12000,waitUntil:'domcontentloaded'});
  if (!response?.ok() || !await page.evaluate(() =>
    typeof moveTo === 'function' && typeof visible === 'function' && typeof joinRoom === 'function' && !!document.querySelector('#you')))
    throw new Notice(cloud&&!pass?'请在本机将 ENCOUNTER_PASS_FILE 指向存有内测口令或邀请码的私人文本文件。':'请检查小屋地址和游戏页面。');
  if(flags.solo)await page.evaluate(()=>{window.EncounterSoloTool=true});
  if (flags.solo && await page.isVisible?.('#startSolo')) await page.click('#startSolo');
  if (!flags.solo) {
    await page.evaluate(listenForPartner);
    const status = await page.evaluate(async ({code,keep,create,resumeOnly}) => {
      if (typeof joinRoom !== 'function') return '游戏尚未开放入房。';
      try {
        if(create){
          const {room,token,seed,humanCode,durable}=await api('create',{as:'blue'});
          if(typeof room!=='string'||!/^\d{6}$/.test(room)||typeof token!=='string'||token.length<20||
             !Number.isSafeInteger(seed)||typeof humanCode!=='string'||!/^\d{12}$/.test(humanCode))
            return '小屋还未返回人类码。请让搭档创建小屋，凭六位门牌入座。';
          if(keep)window.returnByTicket=true;
          // 只把蓝方座位放进游戏。人类码随首帧返回，不写进回程票。
          restart(newGame(seed,1,{room,token,seed,...(durable===true?{durable:true,rev:0}:{})}));
          if(keep&&!Ticket.stamp(S,true))return '放不下这张回程票。';
          sync();wishPage();
          for(let i=0;i<120&&!lastGood&&!S.net.closed;i++)await new Promise(r=>setTimeout(r,50));
          if(!lastGood||S.net.closed)return '小屋暂时没接通，请稍后再试。';
          return {room,humanCode,seed}
        }
        if(keep){
          window.returnByTicket=true;
          if(await (Ticket.restoreBlue?.(code)??Ticket.resumeBlue(code))){
            if(S.net?.room!==code||S.role!==1)return '原来的座位还在旅行，稍后再来。';
            for(let i=0;i<120&&!lastGood&&!S.net.closed;i++)await new Promise(r=>setTimeout(r,50));
            return S.net.closed?'原来的小屋已经散场。':lastGood?'':'小屋暂时没接通。';
          }
          if(resumeOnly)return '请用创建这局时保留的蓝方回程票接回。';
        }
        if(await joinRoom(code)!==true)return '入房未完成。';
        if(keep&&!Ticket.stamp(S,true))return '放不下这张回程票。';
        return '';
      } catch (e) {
        // 小屋仅有这两种可直接展示的入座失败原因。
        if (e.message?.includes('已经到齐')) return '两位旅人已经到齐了。';
        if (e.message?.includes('房间已散场')) return '房间已散场，请核对房号或重新邀请。';
        return create?'创建小屋失败，请检查同游服务。':'入房失败，请确认房号与小屋状态。';
      }
    },{code:flags.room,keep:!!persistent&&flags.keep,create:flags.create,resumeOnly:flags.resumeOnly});
    if (typeof status==='string'&&status) throw new Notice(status);
    if (flags.create) onCreate?.(status);
  }
  await settle(page);
  return page;
}

// 打开面板的首帧透明。在面板真正可读后，采集按钮与正文。
async function observe(page, takeEvents=false, requested=true) {
  await page.waitForFunction(() => {
    const open=document.querySelector('#panel[open]');
    return !open || open.checkVisibility({opacityProperty:true, visibilityProperty:true});
  },null,{timeout:5500});
  // 跟随途中只在主动查看或停止跟随后领取路记。
  const readTrail=requested||await page.evaluate(()=>!window.Footsteps?.following());
  return page.evaluate(onPage,{cmd:'看',takeEvents,readTrail});
}
async function savePaper(page, label) {
  const portrait=label==='保存街坊合影',card=label==='保存街号小卡',night=label==='保存夜游卡';
  const image=await page.evaluate(label=>{
    if(label==='保存夜游卡')return document.querySelector('#panel.nbPanel[open] #nightPrint')?.src||'';
    if(label==='保存街号小卡')return document.querySelector('#panel.nbPanel[open] #doorPic')?.src||'';
    if(label==='保存街坊合影')return document.querySelector('#panel.streetShot[open] #streetPrint')?.src||'';
    const panel=document.querySelector('#panel.stampBook[open]');
    if(!panel || ![...panel.querySelectorAll('button')].some(b=>!b.disabled&&b.textContent.trim()===label))return '';
    const row=window.Stamps.list().find(r=>r.selected);
    if(!row)return '';
    return window.Stamps.png(label==='保存本页'?'page':row.id,row.id);
  }, label);
  if(!image)throw new Notice(night?'先集齐一段故事，打开夜游卡。':card?'先在店门前点街号小卡。':portrait?'请在灯下合影按快门，等照片洗好。':'在旅人印册里选好一页，单枚印章解锁后可保存。');
  if(typeof image!=='string'||!image.startsWith('data:image/png;base64,')||image.length>16000000)
    throw new Notice('图像没有印好，请重试。');
  const png=Buffer.from(image.slice(22),'base64');
  if(png.length<32||png.subarray(0,8).toString('hex')!=='89504e470d0a1a0a'||
      png.readUInt32BE(16)!==(card||night?1200:portrait?1600:1800)||
      !(card||night?[1500]:portrait?[1110,1354,1706,2058]:[2400]).includes(png.readUInt32BE(20)))throw new Notice('图像尺寸不符，请重试。');
  const fs=require('node:fs/promises'),path=require('node:path');
  const dir=path.join(require('node:os').homedir(),'图片','相遇印册');
  await fs.mkdir(dir,{recursive:true,mode:0o700});
  const out=path.join(dir,'相遇-'+(night?'夜游卡':card?'街号小卡':portrait?'街坊合影':label==='保存本页'?'印册':'印章')+'-'+Date.now()+'-'+require('node:crypto').randomBytes(4).toString('hex')+'.png');
  await fs.writeFile(out,png,{flag:'wx',mode:0o600});
  return out;
}
async function execute(page, input) {
  let message;
  let saved;
  let instruction;
  try {
    instruction = parse(input);
    if (instruction.cmd === '退出') return {ok:true,状态:'已退出',...await page.evaluate(onPage,{cmd:'身后'})};
    if (instruction.cmd === '等待') await page.waitForTimeout(instruction.ms);
    else if (instruction.cmd === '等动静') {
      if (instruction.ms>0) {
        try {
          const handle=await page.waitForFunction(()=>window.Footsteps?.following()
            ?window.encounterInbox?.hasSignal()!==false:window.encounterInbox?.ready()!==false,
            null,{timeout:instruction.ms,polling:80});
          await handle.dispose();
        } catch(err) { if(err.name!=='TimeoutError')throw err; }
      }
    }
    else if (instruction.cmd==='点'&&['保存本页','保存此章','保存街坊合影','保存街号小卡','保存夜游卡'].includes(instruction.text)) {
      saved=await savePaper(page,instruction.text);
    }
    else if (!['看','帮助'].includes(instruction.cmd)) {
      message = await page.evaluate(onPage,instruction);
      if (!message) message = await settle(page);
      if (instruction.cmd === '呼唤' && !message) await page.waitForTimeout(400);
    }
  } catch (err) {
    message = err instanceof Notice ? err.message : '操作未完成，请查看当前画面。';
  }
  const takeEvents=!message && instruction?.cmd==='等动静';
  const output = {ok:!message,...await observe(page,takeEvents,instruction?.cmd==='看')};
  if(saved)output[instruction.text==='保存街号小卡'?'街号文件':instruction.text==='保存街坊合影'?'合影文件':'印册文件']=saved;
  if(takeEvents && !output.动静){output.ok=false;message='请在双人小屋入座后等动静。'}
  if (message) output.说明 = message;
  if (instruction?.cmd === '帮助') output.指令 = commands+'、查号';
  return output;
}

// 订阅模式只向本次启动者的 stdout 推送。地点、计数和动作来自游戏，聊天内容留给「搭档」。
function subscribe(page, emit) {
  let busy=false,closed=false,errors=0;
  const timer=setInterval(async()=>{
    if(closed||busy||process.stdout.writableNeedDrain)return;
    busy=true;
    try {
      const event=await page.evaluate(pollBell);
      errors=0;
      if(event&&!closed)emit(event);
    } catch {
      if(++errors>=3&&!closed){stop();emit({类型:'门铃中断',说明:'请重新入座。'})}
    } finally {busy=false}
  },250);
  function stop(){closed=true;clearInterval(timer)}
  page.once('close',stop);
  return stop
}

// 分步结果、指令和面板正文都排在同一句尾声之前。
function storyEnd(value){
  if(value.身后){const line=value.身后;delete value.身后;value.身后=line}
  return value
}

function send(value) {
  storyEnd(value);
  const line = JSON.stringify(value, (_,s) => typeof s === 'string'
    ? s.replace(/[A-Za-z0-9_-]{40,}/g,'…') : s);
  process.stdout.write(line + '\n');
}

// 创建前还没有门牌。先开独立的浏览器目录，留票后只登记目录名。
// 老版本直接按六位门牌存放的蓝方档仍从原处读取。
function ticketProfile(flags) {
  if(flags.solo||flags['no-keep'])return null;
  const path=require('node:path'),fs=require('node:fs');
  const base=process.env.XDG_STATE_HOME||path.join(require('node:os').homedir(),'.local','state');
  const url=new URL(flags.url);
  const host=path.join(base,'axu-encounter-buddy',url.hostname+'-'+(url.port||(flags.url===cloudURL?443:80)));
  const pointer=room=>path.join(host,room+'.blue');
  // 指定旧门牌就用该门牌的原票。无档的普通邀请仍由 --keep 决定是否留票。
  if(!flags.create&&!flags.keep&&!fs.existsSync(pointer(flags.room))&&!fs.existsSync(path.join(host,flags.room)))return null;
  fs.mkdirSync(host,{recursive:true,mode:0o700});
  if(flags.create){
    const dir=fs.mkdtempSync(path.join(host,'blue-'));
    let linked=false;
    return {dir,link(room){
      const tmp=dir+'.tmp';
      fs.writeFileSync(tmp,path.basename(dir),{flag:'wx',mode:0o600});
      fs.renameSync(tmp,pointer(room));linked=true
    },discard(){if(!linked)fs.rmSync(dir,{recursive:true,force:true})}}
  }
  let profile=flags.room;
  if(fs.existsSync(pointer(flags.room))){
    profile=fs.readFileSync(pointer(flags.room),'utf8');
    if(!/^blue-[A-Za-z0-9]{6}$/.test(profile)||!fs.existsSync(path.join(host,profile)))
      throw new Notice('找不到这个门牌的蓝方回程票，请检查本机留票目录。');
  }
  const dir=path.join(host,profile);
  fs.mkdirSync(dir,{recursive:true,mode:0o700});
  return {dir,resumeOnly:profile!==flags.room}
}

// 只给当前进程成功入座的蓝方查号。邀请与浏览器回程票独立，保存在本机私有目录。
async function lookup(page,created,profile){
  const seat=await page.evaluate(()=>{
    if(S.role!==1||!S.net||S.net.closed||!lastGood)return null;
    return {room:S.net.room,seed:S.net.seed,kept:!!Ticket.has()}
  });
  if(!seat)return {ok:false,说明:'请先接回蓝方座位。'};
  let record=created;
  if(!record&&profile?.resumeOnly&&seat.kept){
    try{record=JSON.parse(require('node:fs').readFileSync(profile.dir+'.invite','utf8'))}catch{}
  }
  if(record?.room===seat.room&&record.seed===seat.seed&&Number.isSafeInteger(seat.seed)&&
     typeof record.humanCode==='string'&&/^\d{12}$/.test(record.humanCode))
    return {ok:true,门牌:seat.room,人类码:record.humanCode,说明:'请把 12 位人类码私发给搭档本人。'};
  return {ok:true,门牌:seat.room,说明:'人类码可在原来的橙方设备打开双人房查看。'}
}

async function main() {
  const flags = options(process.argv.slice(2));
  if (flags.help) return send({用法:help,指令:commands+'、查号'});
  let chromium;
  try {
    ({chromium} = require('playwright'));
  }
  catch { throw new Notice('请按《文字搭档.md》安装 Playwright 和 Chromium。'); }
  const {ENCOUNTER_PASS:unused,ENCOUNTER_PASS_FILE:unusedPath,...env}=process.env;
  const launch={headless:true,env,args:[
    '--disable-background-networking','--disable-component-update','--disable-sync',
    '--no-proxy-server','--mute-audio',
    ...(flags.url===cloudURL?[]:['--host-resolver-rules=MAP localhost 127.0.0.1, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'])
  ]};
  const profile=ticketProfile(flags);
  flags.keep=!!profile;
  flags.resumeOnly=!!profile?.resumeOnly;
  let input,unsubscribe,browser,invitation,created;
  const finish = () => { input?.close(); void browser?.close(); };
  process.once('SIGTERM',finish);
  process.once('SIGINT',finish);
  try {
    browser=profile?await chromium.launchPersistentContext(profile.dir,{...launch,viewport:{width:1600,height:900},
      serviceWorkers:'block', locale:'zh-CN',acceptDownloads:false}):await chromium.launch(launch);
    const page = await openGame(browser,flags,profile?browser:null,({room,humanCode,seed})=>{
      profile?.link(room);
      created={room,humanCode,seed};
      invitation={人类码:humanCode,说明:'你已坐在蓝方。只把 12 位人类码私发给搭档本人，请对方在电脑或手机打开同一游戏，点「双人同游」，填人类码后点「接上旅程」入座橙方。换设备时用同一个码同步进度。忘记号码时，单独用「查号」。'};
      if(profile){
        invitation.门牌=room;
        try{require('node:fs').writeFileSync(profile.dir+'.invite',JSON.stringify(created),{flag:'wx',mode:0o600})}
        catch{invitation.说明+='本机邀请未存好，请先保存这份号码。'}
      }
    });
    send({ok:true,身份:flags.solo?'单人试玩':'蓝方',...await observe(page),
      ...(profile?.resumeOnly?{门牌:flags.room}:{}),...invitation});
    invitation=null;
    if(flags.bell)unsubscribe=subscribe(page,send);
    input = createInterface({input:process.stdin,crlfDelay:Infinity,terminal:false});
    for await (const line of input) {
      if (!line.trim()) continue;
      const result = line==='\x1e'?{ok:true,...await page.evaluate(onPage,{cmd:'身后'})}:
        line.trim()==='查号'?{...await lookup(page,created,profile),...await page.evaluate(onPage,{cmd:'身后'})}:
        await execute(page,line);
      if(result.状态==='已退出')unsubscribe?.();
      send(result);
      if (result.状态 === '已退出') break;
    }
  } finally {
    unsubscribe?.();input?.close();
    if(profile&&browser)for(const p of browser.pages())await p.evaluate(async()=>{
      if(window.Travel?.saving?.(S))await Promise.race([Travel.flush(),new Promise(r=>setTimeout(r,600))]);
      window.dispatchEvent(new Event('pagehide'))
    }).catch(()=>{});
    await browser?.close();profile?.discard?.();
  }
}

if (require.main === module) {
  main().catch(err => {
    send({ok:false,说明:err instanceof Notice ? err.message : '请检查本机小屋服务和 Chromium 浏览器是否可用。'});
    process.exitCode = 1;
  });
}
module.exports = {options,parse,openGame,execute,observe,subscribe,storyEnd};
