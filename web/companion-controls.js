'use strict';
// 浏览器座位与命令行使用相同的可见界面。经 Playwright 注入的三个函数不依赖外层闭包。
(()=>{
const commands = '看、往左地图、往右地图、走到 540 430、停下、找搭档、同行、独行、说 一句话、七日约定、长期同住、去 地标名、靠近、查看、呼唤、技能、垂钓、收线、地图、背包、手记、状态、任务、搭档、街坊、点 文字、填写 内容、填写 2 内容、选 天鹅、选 2 内容、关闭、等待 500、等动静 10000、退出';
class Notice extends Error {}

function parse(input) {
  let raw = input.trim();
  if (raw.startsWith('{')) {
    let data;
    try { data = JSON.parse(raw); } catch { throw new Notice('请检查 JSON 格式。'); }
    raw = data.cmd ?? data.指令;
    if (typeof raw !== 'string') throw new Notice('用 cmd 指定指令。');
    if (raw === '走到') raw += ' ' + data.x + ' ' + data.y;
    else if (raw === '等待' || raw === '等动静') raw += ' ' + (data.ms ?? data.毫秒);
    else if (['点','选','去','填写','说'].includes(raw)) {
      const value = data.text ?? data.name ?? data.内容;
      if (typeof value !== 'string') throw new Notice('用 text 填写内容。');
      raw += ' ' + value;
    }
  }
  const [verb] = raw.split(/\s+/,1);
  const arg = raw.slice(verb.length).trim();
  if (verb === '走到') {
    const coords = arg.split(/[\s,，]+/);
    const [x,y] = coords.map(Number);
    if (coords.length !== 2 || !coords.every(n => /^\d+(\.\d+)?$/.test(n)) || x>9000 || y>5600)
      throw new Notice('走到需要画面内的横纵坐标，例如「走到 540 430」。');
    return {cmd:verb,x,y};
  }
  if (verb === '等待' && /^\d+$/.test(arg) && Number(arg)<=120000) return {cmd:verb,ms:Number(arg)};
  if (verb === '等动静' && /^\d+$/.test(arg) && Number(arg)<=20000) return {cmd:verb,ms:Number(arg)};
  if (['点','选','去','填写','说'].includes(verb) && arg) return {cmd:verb,text:arg};
  if (['七日约定','长期同住'].includes(verb)&&!arg) return {cmd:verb};
  if (!arg && ['左','右','往左','往右','往左地图','往右地图'].includes(verb))
    return {cmd:'换图',dir:verb.includes('左')?-1:1};
  if (!arg && ['看','查看','停下','找搭档','同行','独行','靠近','呼唤','技能','垂钓','收线','地图','背包','手记','状态','任务','搭档','街坊','关闭','退出','帮助'].includes(verb))
    return {cmd:verb};
  throw new Notice('可用指令有' + commands + '。');
}

// 读界面，用游戏提供的动作移动，用当前面板上的控件选择、输入。
function onPage({cmd, text, x, y, dir, takeEvents, peek}) {
  const $ = sel => document.querySelector(sel);
  const shown = n => n && (n.checkVisibility ? n.checkVisibility({opacityProperty:true, visibilityProperty:true}) :
    n.getClientRects().length>0 && getComputedStyle(n).visibility==='visible');
  const find = (sel, root = document) => Array.from(root.querySelectorAll(sel)).filter(shown);
  const words = n => shown(n) ? (n.innerText || '').trim().replace(/\s*\n\s*/g,'\n') : '';
  const label = n => shown(n) ? (n.getAttribute('title') || n.getAttribute('aria-label') || words(n)).trim() : '';
  const panel = $('#panel[open]');
  const controls = find('button:not(:disabled),[role="button"]:not([aria-disabled="true"])',panel || document);
  const pins = find('#marks button:not(:disabled)');
  // 可见的暂时禁用项保留编号。例如选中寄件物品前后，河币始终是第 4 格。
  const fields = find('input:not([type]),input[type="text"],input[type="search"],input[type="number"],textarea',panel || document)
    .filter(n=>!n.readOnly);
  const dropdowns = find('select',panel || document);
  const enabled=n=>!n.matches(':disabled');
  const options=n=>n&&enabled(n)?Array.from(n.options).filter(o=>enabled(o)&&!o.hidden):[];
  const fieldLabel=n=>n.getAttribute('aria-label')||Array.from(n.labels?.[0]?.childNodes||[])
    .filter(a=>a.nodeType===3).map(a=>a.textContent.trim()).join('')||n.placeholder||'文本';
  const indexed=()=>text.match(/^(\d+)\s+(.+)$/u);
  const choice = list => {
    const normalized = v => v.replace(/\s+/g,'');
    const matches = (n,exact) => [label(n),words(n),n.getAttribute('aria-label') || ''].some(v => exact ?
      normalized(v) === normalized(text) : normalized(v).includes(normalized(text)));
    const exact = list.filter(n => matches(n,true));
    const candidates = exact.length ? exact : list.filter(n => matches(n,false));
    return candidates.length === 1 ? candidates[0] : null;
  };
  const use = n => {
    if (!n || !shown(n) || n.disabled) return '请从本次观察的按钮或地标中选一个完整名称。';
    if (typeof n.click === 'function') n.click();
    else n.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true,view:window}));
  };
  const pal = $('#pal');
  const inSight = shown(pal) && visible();

  const roam = window.Roam?.active() ? window.Roam : null;
  // 画布上的木棍、箱罐没有 DOM 按钮，取身边亮处最近的同名实物，沿用原野的走近和拾取判定。
  function withinReach(){
    const field=roam?.current();
    if(!field||panel||!window.Hammer)return [];
    const near=new Map();
    for(const item of Hammer.list(field)){
      const dx=item.x-p.fx,dy=item.y-p.fy,d=Math.hypot(dx,dy);
      if(d>355||d>=(near.get(item.name)?.d??Infinity)||!Fireflies.lit(item.x,item.y,field))continue;
      const direction=['右','右下','下','左下','左','左上','上','右上'][(Math.round(Math.atan2(dy,dx)*4/Math.PI)+8)%8];
      near.set(item.name,{item,d,where:d<=140?'伸手可及':direction+Math.round(d/10)+'米'})
    }
    return [...near.values()].sort((a,b)=>a.d-b.d);
  }
  const cast = !panel && controls.find(n=>n.id==='cast');
  const reel = panel?.querySelector('#content #reel');
  if (cmd === '看') {
    // 脚下坐标由画面反投影，外观取自当帧绘制的角色。
    const playfield = $('#world').getBoundingClientRect();
    const self = $('#you');
    const box = self.getBoundingClientRect();
    function costume(n) {
      const [form,hue] = (n.querySelector('.doll')?.dataset.look || '').split(' / ');
      return {外观:form,颜色:hue==='blue'?'蓝':hue==='amber'?'橙':''};
    }
    const levels = Array.from(document.querySelectorAll('#bars em')).map(n => {
      if (!shown(n.parentElement)) return null;
      return Math.round(100*n.getBoundingClientRect().width/n.parentElement.getBoundingClientRect().width);
    });
    const [food,water,energy] = levels;
    const clear = inSight && !pal.classList.contains('unknown');
    const scene = {
      地点:words($('#place b')), 出口:{左:label($('#left')),右:label($('#right'))},
      地标:panel ? [] : pins.map(label), 饱腹:food, 水分:water, 体力:energy,
      自己:shown(self) ? {...costume(self),坐标:[
        Math.round(1600*(box.left+box.width/2-playfield.left)/playfield.width),
        Math.round(900*(box.bottom-playfield.top)/playfield.height)-6
      ],行走中:!panel && self.classList.contains('walking')} : null,
      对方:inSight ? {...(clear ? costume(pal) : {外观:'朦胧的轮廓'}),在近处:nearby()} : null,
      相遇进度:[words($('#quest')),words($('#other'))].filter(Boolean).join(' · '),
      // 鱼竿的悬浮标题随水域变化，文字选择沿用固定的按钮名。
      按钮:controls.filter(n => !n.matches('.pin')).map(n=>n===cast ? n.ariaLabel : label(n)).filter(Boolean),
      对话:panel ? [words($('#head')),words($('#content'))].filter(Boolean).join('\n') : '',
      提示:[words($('#chapter.on')),words($('#toast.on'))].filter(Boolean).join(' · ')
    };
    if(fields.length)scene.输入框=fields.map((n,i)=>{
      const range=n.type==='number'?' 数字'+[n.min,n.max].join('–'):'';
      const value=n.value?' ＝'+n.value.slice(0,48):'';
      return (i+1)+' '+fieldLabel(n)+range+value+(enabled(n)?'':'（暂不可填）')
    });
    if(dropdowns.length){
      scene.选项=[];
      scene.下拉框=dropdowns.map((n,i)=>{
        const first=scene.选项.length+1;
        scene.选项.push(...options(n).map(o=>o.text.trim()));
        return (i+1)+' '+fieldLabel(n)+' ＝'+(n.selectedOptions[0]?.text||'')+
          (enabled(n)?'（选项 '+first+'–'+scene.选项.length+'）':'（暂不可选）')
      })
    }
    if (roam) {
      const view = roam.observe();
      if (panel) view.地标=[];
      else if (window.Neighborhood) {
        const [x,y]=view.自己.坐标;
        const nearbyShops=Neighborhood.shops().map(a=>[a, Math.round(Math.hypot(a.x-x,a.y-y)/10)])
          .filter(([,r])=>r<70).sort((a,b)=>a[1]-b[1]).slice(0,3);
        if(nearbyShops.length)scene.街坊=nearbyShops.map(([a,r])=>
          (a.mine||a.host?'自家':a.owner+'的')+Stalls[a.kind][0]+r+'米'+(a.opened?'':' · 休息'));
      }
      Object.assign(scene,view);
      const near=withinReach();
      if(near.length){
        scene.手边=near.map(({item,where})=>item.name+' · '+where);
        scene.地标=[...new Set([...scene.地标,...near.map(({item})=>item.name)])];
      }
    }
    if (shown(reel)) {
      const pos=Number(reel.dataset.position), radius=Number(reel.dataset.radius);
      scene.垂钓={可收线:controls.includes(reel)};
      if(Number.isFinite(pos)&&Number.isFinite(radius))
        Object.assign(scene.垂钓,{漂点:pos,目标:50,容差:radius});
    }
    // 只补脚下这一小块地的触感。沿途小物的得失取自游戏已显示的提示。
    if(!panel&&!S.trial&&!window.Bay?.shown){
      const here=p.zone ? roam?.current()?.wet(p.fx,p.fy) : wet(p.map,p.x,p.y);
      const textures={
        meadow:['草尖蹭着脚背。','走过的草又慢慢直起来。'],
        forest:['松针踩着软软的。','枯叶在脚下咔嚓一响。'],
        marsh:['泥地咕叽一声，拔脚得使点劲。','芦苇擦着袖子，沙沙响。'],
        sea:['鞋里好像进了一粒沙。','一阵咸风扑到脸上。'],
        city:['石板路把脚步声送回来。','鞋跟敲在砖缝上，嗒。'],
        snow:['雪地咯吱一声。','鞋尖扫起一小撮雪粉。'],
        canyon:['风贴着耳朵呼地过去。','鞋底压着细碎的红砂。'],
        desert:['细沙从脚下滑开了。','风在沙面上梳出一排小波纹。']
      };
      if(!shift)window.Alongside?.describe(scene,cast);
      scene.时分=words($('#place small'));
      scene.脚下=here?'水纹一圈圈散开，脚边凉丝丝的。':textures[p.map]?.[Math.floor(S.steps/510)%2];
    }
    Object.assign(scene,window.encounterInbox?.report());
    if(window.returnByTicket&&S.net)scene.回程票=S.net.week||S.net.stay?Ticket.notice():'普通票 · 2 小时';
    if (takeEvents) Object.assign(scene,window.encounterInbox?.take());
    const extras=!peek&&window.encounterInbox?.finds();
    if(extras?.length)scene.小插曲=extras;
    const summary=!peek&&window.TrailLog?.take();
    if(summary)scene.这一路=summary;
    if(S.mutual&&connected&&S.net&&!S.net.closed){
      const message=window.encounterInbox?.message(peek);
      if(message)scene.搭档说=message;
      const hint=message?'搭档刚跟你说话了。':extras?.length?'刚才的小插曲还记着。':
        summary?'搭档这一路也有新鲜事。':panel&&scene.对话?'故事读到一半也能和搭档说话。':
        scene.搭档?.忙碌?'搭档正在'+scene.搭档.活动+'。':'';
      scene.同游=hint+'「说 一句话」捎给搭档，原地等用「停下」，去身边用「找搭档」。'
    }
    return scene;
  }
  if(cmd==='说'){
    if(!S.mutual||!connected||!S.net||S.net.closed)return '两人相认并连上小屋后就能说话。';
    if(!text||text.length>90||/[\x00-\x1f\x7f]/.test(text))return '说一句 1 到 90 字的短话。';
    if(p.sayAt&&now()-p.sayAt<850)return '上一句刚送出，稍等一下再说。';
    p.say=text;p.sayAt=now();receiveChat(text,true);commit();sync();return
  }
  if(cmd==='七日约定'||cmd==='长期同住'){
    if(!window.returnByTicket)return '用 --keep 留票后，可以和搭档约好再来。';
    if(!S.mutual||!S.net||S.net.closed)return '两个人先在小屋里相认。';
    if(panel)return '先关闭手里的面板。';
    if(cmd==='长期同住')Ticket.stay();else Ticket.agreement();return
  }
  if (['停下','找搭档','同行','独行'].includes(cmd)) {
    if (window.encounterInbox) return window.encounterInbox.order(cmd);
    if (cmd==='停下'){stop();return}
    return '双人相认后就可以同行。';
  }
  if (['去','走到','换图','靠近','任务','点','技能','查看'].includes(cmd)) window.encounterInbox?.newAction(cmd,x,y);
  // 只点击当前显示的控件，节奏、判定和结果都由游戏面板处理。
  if (cmd === '垂钓' || (!panel && cmd === '点' && text === '垂钓')) {
    if (panel) return '请先选择对话按钮或关闭面板。';
    if ($('#curtain.on')) return '正在换地图，请稍候。';
    return cast ? use(cast) : '请走到水边，看到「垂钓」后再试。';
  }
  if (cmd === '收线')
    return controls.includes(reel) ? use(reel) : '等「收线」按钮亮起再试。';
  if (cmd==='街坊'&&!panel) return roam ? use($('#town')) : '走进两侧原野，再翻街坊册。';
  if (roam && !panel && cmd==='去'){
    if(shift||S.trial)return '回到原野后再看看周围。';
    const here=window.Alongside?.options(roam.observe().地标).find(s=>s.name===text);
    if(here?.go){
      window.encounterInbox?.detour();
      if(here.go()===false)return '刚刚这里变了，再看一眼。';
      return
    }
    const match=withinReach().find(({item})=>item.name===text);
    if(match)return roam.visit(match.item);
  }
  if (roam && !panel) return roam.command({cmd,text,x,y,dir});
  if (cmd === '走到' && (x>1600 || y>900))
    return '中心场景的横纵坐标范围为 0–1600、0–900。';
  if (cmd === '关闭') {
    if (!panel) return '当前没有打开的面板。';
    if (shown($('#x'))) return use($('#x'));
    return '请先完成当前选择。';
  }
  if (cmd === '填写') {
    const number=indexed(),available=fields.filter(enabled);
    const numbered=number&&(fields.length>1||number[1]==='1');
    const field=numbered?fields[Number(number[1])-1]:available.length===1?available[0]:available.find(n=>n===document.activeElement);
    if(!field||!enabled(field))return '请按可填的输入框编号操作，如「填写 2 内容」。';
    const value=numbered?number[2]:text;
    if(field.maxLength>=0&&value.length>field.maxLength)return '输入框最多容纳 '+field.maxLength+' 个字符。';
    if(field.type==='number'){
      const probe=field.cloneNode(false);probe.value=value;
      if(!probe.value||!probe.validity.valid)return '请核对数字和范围。'
    }
    field.focus();
    field.value=value;
    field.dispatchEvent(new Event('input',{bubbles:true}));
    field.dispatchEvent(new Event('change',{bubbles:true}));
    return;
  }
  if (cmd === '选' && dropdowns.length) {
    const number=indexed();
    const opts=number?options(dropdowns[Number(number[1])-1]).filter(o=>o.text.trim()===number[2]):
      dropdowns.flatMap(options).filter(o=>o.text.trim()===text);
    if (opts.length !== 1) return '请从选项中选择一个完整名称。';
    const sel = opts[0].closest('select');
    sel.selectedIndex = opts[0].index;
    sel.dispatchEvent(new Event('input',{bubbles:true}));
    sel.dispatchEvent(new Event('change',{bubbles:true}));
    return;
  }
  if (cmd === '点' || cmd === '选') return use(choice(controls));
  if (panel) return '请先选择对话按钮或关闭面板。';
  if ($('#curtain.on')) return '正在换地图，请稍候。';
  switch (cmd) {
    case '去': return use(choice(pins));
    case '走到': moveTo(x,y); break;
    case '换图': gate(dir); break;
    case '靠近': if (!inSight) return '视野里还没有搭档。'; approach(); break;
    case '查看': action(); break;
    case '技能': skill(); break;
    case '地图': mapPage(); break;
    case '呼唤': callOut(); break;
    case '状态': return use($('#status'));
    case '任务': return use($('#quest'));
    case '搭档': return use($('#other'));
    case '背包': return use($('#bag'));
    case '手记': return use($('#diary'));
    default: return '输入「帮助」查看指令。';
  }
}

// 蓝方每次入座独立一批，只有固定事件类型进入缓冲。对白由当前画面和聊天面板提供。
function listenForPartner() {
  const events = new Set(), el = selector=>document.querySelector(selector);
  let serial=0, lastCall=-Infinity, range=0, cue='', walking=false, stoppedAt=0, seated=false;
  const echo=()=>{
    const t=performance.now();
    if(t-lastCall>=3000){events.add('海螺');lastCall=t}
  };
  const replies=[];
  const chat=()=>{
    events.add('新对白');
    if(previous?.活动==='对话')events.delete('搭档忙碌');
    if(S.mutual&&o.say){
      replies.push(String(o.say).slice(0,90));
      if(replies.length>5)replies.shift();
      if(together&&onRoad()&&!modal.open&&!S.trial&&!shift&&!window.Bay?.shown)pause('搭档叫住了你')
    }
  };
  const fished=()=>events.add('被钓起');
  const finds=[];
  let firstPrize=true,visit,fish={},scores={};
  function stories(){
    const landed=S.angling?.landed||{},fairs=window.Bay?.street.book().fairs||{};
    if(visit===S){
      for(const [i,id] of Fishing.ids.entries()){
        if(!landed[id]||fish[id])continue;
        const name=Fishing.names[i];
        finds.push(id==='bellman'?'这钩有点重，原来是钟叔！':RING.includes(id)?
          '鱼篓里扑通一响，头一回钓到'+name+'。':'鱼钩上晃着'+name+'！图鉴多了一页。')
      }
      for(const season of ['春','夏','秋','冬']){
        if(scores[season]>0&&fairs[season]>scores[season])finds.push(season+'季集市，破了自己的纪录！'+scores[season]+' → '+fairs[season]+' 分。')
      }
    }
    visit=S;fish={...landed};scores={...fairs};
    return finds.splice(0).slice(-4)
  }
  const surprises=new MutationObserver(changes=>{
    for(const change of changes){
      const note=change.addedNodes[0]?.textContent||'';
      const hit=note.match(/^(旧板箱|蓝纹陶罐)碎了！(捡到.{1,12} × 1。|只剩几片碎瓷。|木屑里空空的。)$/u);
      if(!hit)continue;
      const won=hit[2].startsWith('捡到');
      events.add(won?'开出宝贝':'敲了个空');
      const sound=won?(firstPrize?'这一趟头一回开出东西！':'叮！'):'扑簌一声。';
      finds.push(sound+hit[1]+'里'+hit[2].replace('捡到','掉出'));
      if(won)firstPrize=false;
      if(finds.length>4)finds.shift()
    }
  });
  surprises.observe(el('#toast'),{childList:true});
  const invitation=()=>events.add('邀约');
  window.addEventListener('encounter:invitation',invitation);
  window.addEventListener('encounter:echo',echo);
  window.addEventListener('encounter:chat',chat);
  window.addEventListener('encounter:fished',fished);
  function close(){
    clearInterval(timer);surprises.disconnect();
    window.removeEventListener('encounter:echo',echo);
    window.removeEventListener('encounter:chat',chat);
    window.removeEventListener('encounter:fished',fished);
    window.removeEventListener('encounter:invitation',invitation);
    window.removeEventListener('pagehide',close);
    events.clear();
    delete window.encounterInbox;
  }
  // 同行只管文字旅人的脚步。看见、靠近仍按游戏的交互距离判定。
  let together=true, previous=null, idleSince=0, onFoot=false, chatting=0, landscape='';
  let waiting='', finding=null;
  const ownArea=()=>p.map+'/'+p.zone;
  const onRoad=()=>p.zone ? Roam.walking() : moving||route.length>0;
  function report(){
    const peer=window.Company?.read();
    if(!peer)return {};
    const {帧号,地图,区号,...publicState}=peer;
    const door=window.Roam?.pin(),outing=door?.invited?'赴约':door?.guest?'串门':'';
    return {搭档:publicState,赶路方式:outing?outing+(onRoad()||shift?'途中':'暂停'):together?'同行':'独行',...window.Rendezvous?.summary(),...(waiting?{停步原因:waiting}:{})};
  }
  function pause(reason){
    stop();
    finding=null;scout=null;excursion=false;
    waiting=reason;
    events.add('停步');
    walking=false;stoppedAt=0;
  }
  function headFor(peer){
    if(!peer.在线||!peer.坐标||(!peer.同区&&!peer.方向)){
      pause('等搭档回到旅途');return;
    }
    if(peer.同区&&peer.距离<=100){pause('到搭档身边了');return}
    const [x,y]=peer.坐标;
    finding={area:ownArea(),target:peer.地点,x,y,at:performance.now()};
    if(peer.同区){
      if(p.zone)Roam.move(x,y,null,'找搭档');
      else moveTo(x,y);
    }else gate(peer.方向==='左'?-1:1);
  }
  function order(cmd){
    const peer=window.Company?.read();
    scout=null;excursion=false;
    if(cmd==='停下'){pause('在原地等');return}
    if(!peer)return '两人相认后就可以同行。';
    if(cmd==='同行'||cmd==='独行'){
      together=cmd==='同行';waiting='';return
    }
    if(!peer.在线||!peer.坐标||S.trial||window.Bay?.shown||shift||modal.open)
      return '等两位旅人都回到路上再找搭档。';
    waiting='';headFor(peer);
  }
  let apartSince=0,excursion=false,scout=null,restUntil=0;
  const noticed=new Set();
  function newAction(cmd,x,y){
    finding=null;waiting='';excursion=false;scout=null;
    if(cmd==='走到'&&together&&S.mutual&&p.zone&&Math.hypot(x-p.fx,y-p.fy)>530)
      scout={area:ownArea(),x:p.fx,y:p.fy,next:0,resume:'走到 '+x+' '+y}
  }
  function notice(t){
    if(!scout||!together||!onRoad()||t<restUntil||t<scout.next||shift||scout.area!==ownArea())return;
    if(Math.hypot(p.fx-scout.x,p.fy-scout.y)<135)return;
    scout.next=t+220;
    const item=window.Alongside?.options([],260).find(s=>!noticed.has(s.key)&&
     (['支线','奇遇','动物'].includes(s.group)||s.group==='敲碎'&&Gear.made('hammer')));
    if(!item)return;
    noticed.add(item.key);if(noticed.size>64)noticed.delete(noticed.values().next().value);
    restUntil=t+20000;
    const resume=scout.resume;
    pause('路边发现了'+item.name+'。去看看用「去 '+item.name+'」，接着走用「'+resume+'」。')
  }
  function track(){
    const a=window.Company?.read(),t=performance.now();
    const last=previous;
    previous=a;
    if(!a){finding=previous=null;onFoot=false;idleSince=0;waiting='';together=true;return}
    if(!a.在线){
      if(last?.在线)events.add('搭档离线');
      onFoot=false;idleSince=0;
    }else{
      if(last?.在线){
        if(last.地点!==a.地点&&a.活动!=='切换区域')events.add('搭档换区');
        if(a.活动!=='对话')chatting=0;
        if(a.活动==='对话'){
          chatting ||= t;
          if(t-chatting>1150&&chatting>0){events.add('搭档忙碌');chatting=-1}
        }else if(a.忙碌&&a.活动!==last.活动&&a.活动!=='切换区域')events.add('搭档忙碌');
        if(!a.忙碌&&last.忙碌&&!['切换区域','对话'].includes(last.活动))events.add('搭档继续');
      }else if(last&&!last.在线&&lastSeen)events.add('搭档回来');
      lastSeen=true;
      if(a.行走中){
        if(!onFoot&&waiting)events.add('搭档出发');
        onFoot=true;idleSince=0;
      }else if(a.忙碌){onFoot=false;idleSince=0}
      else if(onFoot){
        idleSince ||= t;
        if(t-idleSince>=320){events.add('搭档停步');onFoot=false;idleSince=0}
      }
    }
    if(S.trial||window.Bay?.shown||modal.open){finding=null;excursion=false;scout=null;return}
    if(finding){
      if(!a.在线||!a.坐标||a.地点!==finding.target){pause('搭档换了位置，停下看看');return}
      if(a.同区&&a.距离<=100){pause('到搭档身边了');return}
      if(ownArea()!==finding.area){
        // 一次最多带过一条边界，入区后立即替换游戏自动续走的路线。
        stop();
        if(a.同区)headFor(a);else pause('走过一段路，再看搭档的方向');
      }else if(a.同区&&t-finding.at>650&&Math.hypot(a.坐标[0]-finding.x,a.坐标[1]-finding.y)>100){
        headFor(a);
      }else if(!onRoad())pause('走到能落脚的地方了');
      return;
    }
    if(!together||!onRoad()){apartSince=0;excursion=false;scout=null;return}
    if(!a.在线){pause('等搭档重新连上');return}
    if(window.Roam?.pin()?.invited||window.Roam?.pin()?.guest){apartSince=0;return}
    if(!a.同区){
      if(a.活动==='切换区域')return;
      // 对方已经先过界，仍在向她所在的那一侧走就跟过去。自己先过界则留在路口。
      const next=p.zone?Roam.heading():Math.sign((route.at(-1)?.x??p.x)-p.x);
      if(next&&a.方向===(next<0?'左':'右')&&foot?.area===ownArea())return;
      pause('已分区，停下等搭档或用「找搭档」');return
    }
    // 指定了附近某件东西就走完这小段。远行仍会等人，或在头一次遇到奇遇时给出选择。
    if(excursion)return;
    if(!a.忙碌&&a.距离<=320){notice(t);if(waiting)return}
    const limit=a.忙碌?115:a.行走中?320:180;
    if(a.距离<limit){apartSince=0;return}
    // 同伴在前方时可以从远处赶上。判断自己这几步有没有靠近，避开网络两帧间的误判。
    const [x,y]=a.坐标,px=p.zone?p.fx:p.x,py=p.zone?p.fy:p.y;
    if(foot?.area===ownArea()&&((foot.x===px&&foot.y===py)||Math.hypot(x-foot.x,y-foot.y)>Math.hypot(x-px,y-py)+.5))return;
    // 同时出发时，另一方的第一步需要两次同步才能到达。
    if(!a.忙碌&&!a.行走中&&a.距离<266){
      apartSince ||= t;
      if(t-apartSince<340)return;
    }
    apartSince=0;
    pause(a.忙碌?'搭档正在'+a.活动+'，等一等':a.行走中?'等搭档跟上':'搭档停下了');
  }
  let foot=null,lastSeen=false;
  function follow(){
    track();
    foot={area:ownArea(),x:p.zone?p.fx:p.x,y:p.zone?p.fy:p.y};
  }
  function sample(){
    if(!el('#other span')){if(seated)close();return}
    seated=true;
    if(el('#curtain.on'))return;
    follow();
    const area=ownArea();
    if(landscape&&area!==landscape)events.add('换了风景');
    landscape=area;
    const roaming=window.Roam?.active();
    const trial=el('#hud.onTrial');
    const shown=!trial && (roaming || (el('#pal')?.checkVisibility?.({opacityProperty:true,visibilityProperty:true})??!!el('#pal')?.getClientRects().length));
    const level=shown && visible() ? (nearby()?2:1) : 0;
    if(level>range)events.add(level===2?'靠近':'看见');
    range=level;
    const task=el('#quest')?.textContent || '';
    const next=task.match(/^(说出你看见的|同路 ·|合鸣 ·|抵达 ·|选一处落脚的地方|沿着潮声去海边|循着潮声去海边|去双人秋千)/)?.[0] || '';
    if(next && next!==cue)events.add('协作');
    cue=next;
    const moving=onRoad();
    if(trial){walking=false;stoppedAt=0}
    else if(moving){walking=true;stoppedAt=0}
    else if(walking){
      // 原野转场和短暂停顿只算同一段路。
      const t=performance.now();
      if(!stoppedAt)stoppedAt=t;
      if(t-stoppedAt>=300){events.add('停步');walking=false;stoppedAt=0}
    }
  }
  const timer=setInterval(sample,80);
  window.addEventListener('pagehide',close);
  window.encounterInbox={
    report,order,finds:stories,seeking:()=>!!finding,newAction,detour(){excursion=true},
    message(peek){return (peek?replies:replies.splice(0)).join(' ／ ')},
    ready:()=>events.size>0||!!window.TrailLog?.ready(),
    take(){
      if(window.TrailLog?.ready())events.add('搭档见闻');
      const list=[...events];
      events.clear();
      return {批次:list.length?++serial:0,动静:list};
    }
  };
}

function pollBell(){
  const box=window.encounterInbox;
  if(!box)return;
  const t=performance.now(),peer=window.Company?.read();
  const state=box.bell??={last:0,walked:0,point:null,place:'',movedAt:-60000};
  if(peer?.在线&&peer.坐标){
    if(state.point&&state.place===peer.地点){
      const d=Math.hypot(peer.坐标[0]-state.point[0],peer.坐标[1]-state.point[1]);
      if(d<=420)state.walked+=d;
    }else state.walked=0;
    state.place=peer.地点;state.point=peer.坐标;
  }else{state.point=null;state.walked=0}
  const far=state.walked>=1200&&t-state.movedAt>30000;
  if(t-state.last<900||(!box.ready()&&!far))return;
  const packet=box.take(),found=window.TrailLog?.take();
  // 另一种动静可能在见闻的 450 毫秒合并期内先到，既然已取到小记，门铃也带上它。
  if(found&&!packet.动静.includes('搭档见闻'))packet.动静.push('搭档见闻');
  if(far){packet.动静.push('搭档赶路');state.movedAt=t;state.walked=0}
  if(!packet.动静.length&&!found)return;
  state.last=t;
  const ev={类型:'动静',序号:state.sequence=(state.sequence||0)+1,动静:packet.动静};
  if(found)ev.这一路=found;
  if(peer?.在线)ev.搭档={地点:peer.地点,活动:peer.活动,方向:peer.方向,距离:peer.距离};
  return ev
}

const controls={commands,Notice,parse,onPage,listenForPartner,pollBell};
if(typeof module==='object'&&module.exports)module.exports=controls;
else if(window.EncounterSeatScope)window.EncounterControls=controls;
})();
