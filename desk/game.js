'use strict';

const W = 450, H = 800, SESSION_MS = 25 * 60 * 1000;
const stains = [
  { x: 132, y: 494, rx: 79, ry: 54 },
  { x: 303, y: 488, rx: 82, ry: 55 },
  { x: 207, y: 606, rx: 80, ry: 51 }
];
// A narrow pass across Z, X and C. Use this geometry for both the mask and the score.
const firstPass={a:{x:91,y:516},b:{x:150,y:510},radius:16};
const brushRadius=54;
const clutter = [
  { kind: 'box', x: 70, y: 408, angle: -0.19, w: 72, h: 65, bin: 0 },
  { kind: 'tea', x: 68, y: 607, angle: -0.34, w: 62, h: 73, bin: 0 },
  { kind: 'wire', x: 355, y: 611, angle: 0.13, w: 82, h: 59, bin: 1 }
];
const bins = [{x:118,y:738},{x:332,y:738}];
const clamp = (v, low=0, high=1) => Math.max(low,Math.min(high,v));
const mix = (a,b,t) => a+(b-a)*t;
const smooth = v => v*v*(3-2*v);
const easeOut = v => 1-(1-v)**3;
const TAU = Math.PI*2;
const INK='#53342B', CREAM='#FFF6E3', WHITE='#FFFEF9', ORANGE='#F07D1A';
const MINT='#5DCEAD', TEAL='#157B69';
const spring = q => 1 - Math.exp(-6*q)*Math.cos(10*q);

function timeCode(ms) {
  const sec = Math.ceil(Math.max(0,ms)/1000);
  return String(Math.floor(sec/60)).padStart(2,'0') + ':' + String(sec%60).padStart(2,'0');
}

// Swept segment tests keep fast swipes accurate on low frame rate touch screens.
function swept(p,a,b,r) {
  const dx=b.x-a.x, dy=b.y-a.y;
  const f=clamp(((p.x-a.x)*dx+(p.y-a.y)*dy)/(dx*dx+dy*dy || 1));
  return (p.x-a.x-f*dx)**2+(p.y-a.y-f*dy)**2 <= r*r;
}
function sampleStain(stain) {
  const points=[];
  for(let y=-4;y<=4;y++) for(let x=-4;x<=4;x++) {
    if(x*x+y*y<=16) points.push({x:stain.x+x*stain.rx/4, y:stain.y+y*stain.ry/4});
  }
  return {points, initial:points.length, value:0};
}

function scrub(zone,a,b,radius) {
  zone.points=zone.points.filter(p=>!swept(p,a,b,radius));
  zone.value=clamp((zone.initial-zone.points.length)/(zone.initial*.37));
}

class DeskGame {
  constructor() { this.reset(); }
  reset() {
    this.stage='wipe';
    this.zones=stains.map(sampleStain);
    scrub(this.zones[0],firstPass.a,firstPass.b,firstPass.radius);
    this.sorted=new Set();
    this.goal=null;
    this.timer='ready';
    this.remaining=SESSION_MS;
    this.deadline=null;
  }
  get progress() {
    return Math.round(this.zones.reduce((sum,z)=>sum+z.value,0)*70/3 + this.sorted.size*10);
  }
  wipe(a,b) {
    const cleared=[];
    if(this.stage!=='wipe') return cleared;
    this.zones.forEach((zone,i)=>{
      if(zone.value===1) return;
      scrub(zone,a,b,brushRadius);
      if(zone.value===1) cleared.push(i);
    });
    if(this.zones.every(z=>z.value===1)) this.stage='sort';
    return cleared;
  }
  pick(p) {
    if(this.stage!=='sort') return -1;
    return clutter.findIndex((v,i)=>!this.sorted.has(i) && Math.abs(v.x-p.x)<=v.w && Math.abs(v.y-p.y)<=v.h);
  }
  nearBin(i,p) {
    const target=bins[clutter[i].bin];
    return p.y>=681 && p.y<=H+24 && Math.abs(target.x-p.x)<107;
  }
  drop(i,p) {
    if(this.stage!=='sort'||!clutter[i]||this.sorted.has(i)||!this.nearBin(i,p)) return false;
    this.sorted.add(i);
    if(this.sorted.size===clutter.length) this.stage='focus';
    return true;
  }
  choose(i) {
    if(this.stage==='focus' && this.timer==='ready' && [0,1,2].includes(i)) this.goal=i;
  }
  toggle(now) {
    if(this.goal===null || this.timer==='done') return;
    if(this.timer==='running'){
      this.tick(now);
      if(this.timer!=='done') this.timer='paused';
    } else {
      this.deadline=now+this.remaining;
      this.timer='running';
    }
  }
  tick(now) {
    if(this.timer!=='running') return;
    this.remaining=clamp(this.deadline-now,0,SESSION_MS);
    if(!this.remaining) this.timer='done';
  }
}

if(typeof module!=='undefined' && module.exports) {
  module.exports={DeskGame, timeCode, clutter, stains, bins, SESSION_MS};
}
if (typeof document!=='undefined') initGame();

function initGame(){
  const canvas=document.getElementById('desk'), paper=document.getElementById('paper');
  const game=document.getElementById('game'), status=document.getElementById('status');
  const clock=document.getElementById('clock');
  const state=new DeskGame();
  const initialProgress=state.progress;
  const url=new URLSearchParams(location.search);
  let auto=url.get('demo')==='1', english=url.get('lang')==='en', sound=true;
  const ctx=canvas.getContext('2d',{alpha:false});
  let g=ctx;
  let t=0, startTime=null, prev=0, lastAction=0, stageAt=0, shownProgress=initialProgress;
  let pointer=null, drag=null, hover='', pressed='', demoHand=null, wipeDir=0;
  let effects=[], tags=[], flights=[], cursorTrail=[], layers={}, dirt=[];
  let ringAt=0, panelReady=false, incorrect=-10, justSorted=[-10,-10], lastScrub=-10, selectedAt=-10;
  let demoIndex=0, jumpAt=-10;

  const clearAt=stains.map(()=>-10);
  let mood='mess', moodAt=-1, wipedAt=-10, progressAt=-10, milestones=[];
  let previousFrame=null;
  const fontStack='ui-rounded, "Arial Rounded MT Bold", system-ui, "PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif';
  const tr=(zh,en)=>english?en:zh;
  const goals=()=>[tr('回消息','Messages'),tr('刷热搜','Trending'),tr('改PPT','Edit slides')];
  const title=()=>tr('橘工工位深度清洁','Jugong’s Desk Cleanup');
  const hook=()=>tr('先擦键盘，再开25分钟','Wipe the keys, then focus 25 min');
  const instruction=()=>state.zones[0].value===1 && state.zones[1].value===1 ?
    tr('擦掉咖啡渍','Wipe up the coffee') : tr('划开键盘，解锁25分钟专注','Swipe to unlock 25 min of focus');
  const sortText=()=>tr('收好三样，就能专注啦！','Put three things away to focus!');
  const focusText=()=>tr('清完这格，只做25分钟','All clear! Focus for 25 min');
  const replayText=()=>tr('打回原形（再乱一次）','Mess it up again');
  const startText=()=>({
    ready:tr('开始专注','Start focus'),running:tr('暂停','Pause'),
    paused:tr('继续专注','Resume'),done:tr('再专注 25 分钟','Focus for 25 more')
  }[state.timer]);

  // All illustration and input coordinates share this fixed portrait space.
  function prepare(context,scale) {
    context.setTransform(scale,0,0,scale,0,0);
    context.globalAlpha=1;
    context.lineJoin=context.lineCap='round';
  }
  function local(x,y,angle,scale,fn){
    g.save(); g.translate(x,y);
    if(angle) g.rotate(angle);
    if(scale!==1) g.scale(scale,scale);
    fn(); g.restore();
  }
  function paint(shape,fill,stroke,w){
    if(fill){ g.fillStyle=fill; g.fill(shape); }
    if(stroke && w){ g.strokeStyle=stroke; g.lineWidth=w; g.stroke(shape); }
    return shape;
  }
  function path(d,fill,stroke=null,w=2.6){ return paint(new Path2D(d),fill,stroke,w); }
  function line(d,color=INK,w=2.5){ path(d,null,color,w); }
  function rect(x,y,w,h,r,fill,stroke=null,lw=2.6){
    const p=new Path2D();
    if(!r) p.rect(x,y,w,h);
    else if(p.roundRect) p.roundRect(x,y,w,h,r);
    else {
      const k=Math.min(r,w/2,h/2);
      p.moveTo(x+k,y);
      p.arcTo(x+w,y,x+w,y+h,k);p.arcTo(x+w,y+h,x,y+h,k);
      p.arcTo(x,y+h,x,y,k);p.arcTo(x,y,x+w,y,k);
      p.closePath();
    }
    return paint(p,fill,stroke,lw);
  }
  function oval(x,y,rx,ry,fill,stroke=null,w=2.4,angle=0){
    const p=new Path2D(); p.ellipse(x,y,rx,ry,angle,0,TAU);
    return paint(p,fill,stroke,w);
  }
  function dot(x,y,r,fill,stroke=null,w=2.4){ return oval(x,y,r,r,fill,stroke,w); }
  function gradient(y,h,a,b){
    const grad=g.createLinearGradient(0,y,0,y+h);
    grad.addColorStop(0,a); grad.addColorStop(1,b);
    return grad;
  }
  function label(value,x,y,size,color=INK,align='center',weight=800,maxWidth=450,extra=0){
    g.font=weight+' '+size+'px '+fontStack;
    g.textAlign=align; g.textBaseline='middle'; g.fillStyle=color;
    if(extra){ g.lineWidth=extra; g.strokeStyle=color; g.strokeText(value,x,y,maxWidth); }
    g.fillText(value,x,y,maxWidth);
  }
  function raisedText(value,x,y,size,color,width,align='center'){
    label(value,x,y+1.6,size,'#cf883e66',align,900,width,4);
    label(value,x,y,size,WHITE,align,900,width,3.6);
    label(value,x,y,size,color,align,900,width,size*.038);
  }
  function rand(seed){
    return ()=>{ seed=(Math.imul(seed,1664525)+1013904223)>>>0; return seed/4294967296; };
  }
  function spark(x,y,s,fill='#ffdc4e',stroke=INK,w=2){
    if(s<=.01) return;
    local(x,y,0,s/10,()=>path('M0 -12 Q1.7 -2 10 0 Q1.7 2 0 12 Q-2 2 -10 0 Q-2 -2 0 -12Z',fill,stroke,w*10/s));
  }
  function paw(x,y,s,angle,fill,stroke=INK,w=2.4){
    local(x,y,angle,s,()=>{
      path('M-12 8C-12 4 -9 4 -7 1Q0 -9 7 1C10 5 13 5 12 10Q11 16 4 14Q0 12 -4 14C-10 16 -13 13 -12 8Z',fill,stroke,w);
      for(const sign of [-1,1]){
        oval(sign*5.3,-10,3.9,5.7,fill,stroke,w,sign*.17);
        oval(sign*13,-3,3.35,4.7,fill,stroke,w,sign*.45);
      }
    });
  }
  function layer(draw){
    const c=document.createElement('canvas');
    c.width=canvas.width; c.height=canvas.height;
    const prevG=g; g=c.getContext('2d'); prepare(g,c.width/W);
    draw(); g=prevG;
    return c;
  }
  function showLayer(c){ g.drawImage(c,0,0,W,H); }

  // The desktop surround is drawn independently so the game can fill a phone.
  function backdrop(){
    const ratio=Math.min(2,window.devicePixelRatio||1);
    const width=innerWidth,height=innerHeight;
    paper.width=width*ratio; paper.height=height*ratio;
    g=paper.getContext('2d'); prepare(g,ratio);
    const side=(width-game.getBoundingClientRect().width)/2;
    const color='#e5b975';
    if(side>95){
      const sc=Math.min(1.4,side/275,height/770);
      g.globalAlpha=.62;
      function swirl(x,y,a,d){
        local(x,y,a,sc,()=>{
          g.setLineDash([6,9]); line(d,color,2.7); g.setLineDash([]);
        });
      }
      local(side*.42,height*.24,-.3,sc,()=>{
        paw(-9,0,1.72,0,'#ffedbf',color,1.8);
        spark(40,-33,9,'#ffdf89',color);spark(28,-12,4,color,null);
      });
      swirl(side*.32,height*.72,-.18,'M-160 -75 Q-80 -105 -76 -49 C-69 38 40 -7 7 -30 C-27 -52 -12 44 102 15');
      local(side*.32,height*.72,-.18,sc,()=>{
        path('M111 13L170 -18L151 39L135 22L124 31L124 20Z','#fffaf1',color,3);
        line('M125 30L132 19L170 -18L124 20 M132 19L153 38',color,2.6);
      });
      local(width-side*.45,height*.29,.2,sc,()=>{
        line('M-44 18 C-21 -37 -25 50 2 1 S16 28 41 -15',color,5);
        spark(-47,-25,10,'#ffdf89',color); spark(45,28,7,'#fffaf1',color);
        spark(68,6,13,'#ffdf89',color);
      });
      local(width-side*.54,height*.78,.41,sc,()=>{
        paw(18,5,1.46,0,'#ffedbf',color,2);
        paw(-44,-47,1.28,-.1,'#ffedbf',color,2);
      });
      for(const [x,y] of [[side*.77,.47],[width-side*.79,.63],[width-side*.22,.1],[side*.26,.9]]){
        spark(x,y*height,12*sc,'#ffdf89',color,2*sc);
      }
    }
    g=ctx;
  }
  function wall(){
    rect(0,100,W,240,0,gradient(100,230,'#a7ded1','#8fd0c7'));
    for(let i=0;i<W;i+=42) rect(i,100,20,235,0,'#fcffdf35');
    for(let i=110;i<340;i+=42) rect(0,i,W,20,0,'#fcffdf35');
    path('M137 105H227L54 317H-30V279Z M246 105H276L102 317H72Z M316 105H340L162 317H141Z','#fffad34a');
    rect(0,307,450,18,0,'#fce2aa','#845338',2.6);
    rect(0,310,450,4,0,'#fff7d3');
    // A trailing vine and a taped snapshot at opposite corners of the wall.
    line('M10 99 Q8 137 37 159 T10 221 M13 123 Q59 139 65 102','#608562',4);
    function leaf(x,y,a,s){
      local(x,y,a,s,()=>{
        path('M0 0C-20 -6 -27 11 -4 34Q0 37 4 34C26 13 20 -7 0 0Z','#8ac97d','#416552',2.5);
        path('M0 1Q-8 7 0 34C24 12 18 -6 0 1Z','#66b67a');
        line('M0 3V25','#416552',1.9);line('M-10 6Q-14 11 -10 15','#d6ed94',3.1);
      });
    }
    leaf(40,122,-.56,.94);leaf(13,134,.46,1.1);
    leaf(33,154,-.4,1);leaf(30,175,.81,.82);leaf(17,197,.08,.78);
    local(420,170,.21,1,()=>{
      rect(-35,-37,78,86,3,'#5c917e48');
      rect(-38,-41,78,85,3,WHITE,'#856248',2.1);
      rect(-31,-34,64,60,0,'#8ad8ed');
      dot(12,-14,10,'#ffe366');
      path('M-31 17L-10 -16L9 16L33 2V24H-31Z','#619e9c');
      path('M-20 0L-10 -16L-1 -1L-7 -4L-11 0L-14 -5Z',WHITE);
      path('M-31 15Q6 2 33 14V24H-31Z','#93c976');
      rect(-17,-48,37,15,1,'#ffab99d9');
      line('M-9 -46L-13 -36 M2 -46L-2 -36 M13 -46L9 -36','#ffdfb8',3);
    });
  }
  function wood(){
    rect(-4,321,458,485,1,gradient(321,376,'#ffbc74','#ffe0a2'),INK,3);
    rect(0,323,450,5,0,'#ffe6aa');
    const rng=rand(13);
    for(let row=0;row<38;row++){
      const y=336+row*9.7;
      for(let x=-100+rng()*80;x<460;x+=70+rng()*120){
        const len=26+rng()*95;
        const end=y+rng()*4;
        line('M'+x+' '+y+' q'+len*.4+' '+(rng()-.5)*10+' '+len+' '+(end-y),
          rng()<.51?'#eb985362':'#ffe8aeaa',1.2+rng()*1.8);
      }
    }
    for(const y of [413,556,678]) {
      line('M0 '+y+' q130 -2 250 0 t220 0','#de8d56',2.1);
      line('M0 '+(y+3)+' H460','#ffebb1',1.8);
    }
    for(const [x,y] of [[50,383],[393,448],[125,640],[266,567],[21,513],[435,656]]){
      oval(x,y,14,3.4,null,'#e998575e',1.8); oval(x,y,6,1.5,'#de8d565e');
    }
    // Light from the window falls across both the desk and the keys.
    path('M67 328H172L-5 555V408Z M187 328H208L-5 602V568Z M440 328H450V513L314 690H163Z','#fff6bb38');
    // Mouse mat, monitor foot and shadows.
    oval(163,407,101,13,'#b85e322e');
    path('M134 353 H191 L197 391 H128Z','#d5ad85',INK,3);
    path('M134 371H191L192 382H132Z','#976246');
    rect(98,388,128,19,9,'#d29f7d',INK,3);
    rect(99,386,126,15,7,'#ffefd1',INK,2.6);
    line('M112 390H171','#fffcf1',3);
    line('M260 366Q272 409 350 415Q393 419 390 461',INK,7);
    line('M260 365Q272 408 350 414Q393 418 390 461','#ffedd0',2.5);
    local(394,498,.083,1,()=>{
      rect(-56,-60,118,129,21,'#b4694533');
      rect(-56,-63,118,126,21,'#72b3ac',INK,2.9);
      rect(-55,-63,116,122,21,gradient(-62,122,'#ace7cf','#76cabb'),INK,2);
      g.setLineDash([4,5]);rect(-48,-56,102,108,15,null,'#d6f4d3',2);g.setLineDash([]);
      paw(3,11,1.85,0,'#7cc4b4',null);
      oval(1,9,32,43,'#55857275');
      rect(-28,-44,56,85,28,'#c7a281',INK,3);
      rect(-28,-44,56,79,28,gradient(-44,79,WHITE,CREAM),INK,2.5);
      line('M-22 -20Q-21 -33 -10 -36',WHITE,3);
      line('M0 -44V-11 M-27 -11Q0 -6 27 -11',INK,2.4);
      rect(-5,-33,10,17,5,'#ff994c',INK,2.2);line('M-1 -28V-25','#ffda91',2.3);
      paw(0,13,.44,0,'#e4af78',null);
    });
  }
  function keyboard(){
    local(197,492,-.049,1,()=>{
      rect(-141,-52,290,127,13,'#aa592e3d');
      rect(-144,-55,290,126,13,'#85401e35');
      rect(-145,-59,290,126,14,'#c09071',INK,3.4);
      rect(-145,-62,290,121,13,gradient(-62,121,'#fff9e6','#ffe8ba'),INK,3.2);
      line('M-136 -53Q-134 -57 -125 -57 H132','#fffdf2',3.2);
      rect(-136,-53,272,103,7,'#97694d',INK,2.3);
      const keys=[
        ['esc','1','2','3','4','5','6','7','8','9','0','←'],
        ['⇥','Q','W','E','R','T','Y','U','I','O','P','/'],
        ['','','A','S','D','F','G','H','J','K','L','↵'],
        ['⇧','Z','X','C','V','B','N','M',',','.','↑',''],
        ['ctrl','','alt',' ','alt','','←','↓','→']
      ];
      keys.forEach((keys,row)=>{
        const y=-51+row*20.2;
        let left=-134;
        const widths=keys.map(k=>k===' '?5.6:k==='esc'||k==='⇥'||k==='⇧'||k==='↵'||k==='ctrl'?1.42:1);
        const unit=268/widths.reduce((s,v)=>s+v);
        keys.forEach((k,i)=>{
          const w=unit*widths[i]-1.4, x=left+.7;
          left+=unit*widths[i];
          const special=['esc','↵',' '].includes(k), other=['⇥','⇧','↑','↓','←','→'].includes(k);
          if(row===3 && i>=1 && i<=3){
            rect(x,y,w,18.8,3.4,'#68d0bf','#275852',1.5);
            rect(x+.45,y,w-.9,15,3,gradient(y,15,WHITE,'#c5fff4'),'#309485',1);
            line('M'+(x+3)+' '+(y+2)+'h12',WHITE,2.2);
            label(k,x+w/2,y+7.7,10.4,'#155e56','center',900,w-2,.4);
            return;
          }
          rect(x,y,w,18.8,3.4,special?'#dc713f':other?'#6fb8ae':'#d3ae88','#65402f',1.5);
          rect(x+.6,y,w-1.2,14.8,3,special?'#ff9e41':other?'#a2e4cf':'#fffdf1','#805a45',1);
          rect(x+2,y+1.2,w-4,1.4,.7,special?'#ffd18c':other?'#dffbe8':'#fff');
          if(k===' ') paw(x+w*.5,y+7.5,.35,0,WHITE,null);
          else label(k,x+w*.5,y+7.6,k.length>1?7.6:9,'#6c4731','center',700,w-2);
        });
      });
    });
  }
  function monitor(){
    rect(24,208,271,166,17,'#8d562f48');
    rect(22,200,271,169,17,'#d3a885',INK,3.4);
    rect(20,197,272,165,16,gradient(197,165,'#fff9dd','#ffedc4'),INK,3.4);
    line('M27 214 Q27 202 40 203 H274','#fffef7',4);
    rect(32,209,248,134,9,'#704837',INK,2.6);
    g.save();
    g.clip(rect(36,214,240,125,6,gradient(214,115,'#6bbdd8','#bdf2f2')));
    dot(215,252,22,'#ffea7c');
    function cloud(x,y,s){
      local(x,y,0,s,()=>path('M0 0H71V-8H62V-13H50V-23H30V-15H17V-10H6V-5H0Z','#fffdec'));
    }
    cloud(50,243,.8);cloud(197,270,.82);cloud(136,230,.42);
    path('M29 317L86 263L119 285L158 251L220 293L248 264L294 312V353H29Z','#78afa3');
    path('M130 275L158 251L187 271L170 268L160 274L149 268Z','#fffde9');
    path('M29 293Q81 280 157 305Q256 264 290 289V340H29Z','#8fce71');
    path('M29 307Q94 283 182 310Q225 325 295 297V344H29Z','#c1e77a');
    path('M115 339Q171 322 162 315T176 300Q164 309 189 317Q219 328 192 340Z','#fff2ae');
    for(const [x,y] of [[70,308],[90,298],[230,303],[244,318],[58,319],[201,308]]){
      rect(x,y,4,4,0,WHITE);rect(x+4,y-3,3,3,0,'#fff971');
    }
    path('M76 212H104L45 340H22Z M114 212H127L68 340H55Z','#ffffff25');
    for(let i=0;i<3;i++) {
      local(45,225+29*i,0,1,()=>{
        path('M0 2V0H8L11 3H20V16H0Z',i===2?'#ffaaa2':'#f9cb50','#604337',1.6);
        rect(0,5,20,11,1,i===2?'#ffccc9':'#ffe271','#604337',1.5);
        line('M3 8H11',WHITE,1.3);
      });
    }
    g.restore();
    rect(36,214,240,125,6,null,INK,1.8);
    paw(157,352,.42,0,'#b88260',null);
    dot(268,352,3.8,'#67dcaa',INK,1.7);
    line('M235 353h5m7 0h5','#a17250',2.8);
  }
  function popup(x,y,w,h,c,main){
    local(x,y,0,1,()=>{
      rect(3,5,w,h,6,'#44303549');
      rect(0,0,w,h,6,c,INK,2.4);
      rect(1.4,15,w-2.8,h-16.5,3.8,'#fff8df');
      line('M1 15H'+(w-1),INK,1.9);
      dot(9,7.5,2.2,WHITE);dot(16,7.5,2.2,WHITE);
      line('M'+(w-13)+' 5l6 6m-6 0l6 -6',INK,2);
      if(main){
        path('M15 49L28 25Q31 20 34 25L47 49Q49 54 44 54H18Q12 54 15 49Z','#ffcd49',INK,2.4);
        line('M31 32V41',INK,3.6);dot(31,47,2,INK);
        label('ERROR!',89,39,19,'#b93b2a','center',900,w-58,.65);
      }else {
        rect(11,25,32,5,2.5,'#efb38b');
        rect(11,36,55,4,2,'#f3d8b5');
        dot(w-20,34,12,'#f08c78',INK,1.8);
        line('M'+(w-20)+' 27v7',WHITE,3); dot(w-20,39,1.65,WHITE);
      }
    });
  }
  function popups(){
    function windowAt(i,x,y,w,h,color){
      const q=state.zones[i].value===1 ? clamp((t-clearAt[i])/.24) : 0;
      if(q===1) return;
      const shake=i===0 ? Math.sin(t*36)*clamp(1-(t%3.4)/.35)*1.5 : 0;
      local(x+w/2+shake,y+h/2-q*12,-q*.18,1+.12*Math.sin(q*Math.PI)-q*q,()=>{
        popup(-w/2,-h/2,w,h,color,i===0);
      });
    }
    windowAt(2,81,222,110,61,'#ffab50');
    windowAt(1,161,251,105,60,'#fe9478');
    windowAt(0,89,260,136,67,'#ff7461');
  }
  function scraps(i) {
    // Small disposable scraps go with the stain they belong to.
    function paperBall(x,y,size,a){
      local(x,y,a,size,()=>{
        path('M-21 -2L-16 -15L-5 -18L8 -16L19 -8L20 3L13 14L4 17L-9 13L-16 9Z','#fffae5','#ac7953',2.4);
        path('M-21 -2L-8 2L-4 11L6 3L19 -6L19 3L13 13L4 16L-9 13L-16 9Z','#dfbd98');
        line('M-17 -12L-9 -5L-12 5M-7 11L2 3L-2 -2L4 -11L11 -7L18 -8M7 12L5 4L12 0','#b0866b',1.8);
      });
    }
    function note(x,y,a,fill){
      local(x,y,a,1,()=>{
        rect(-26,-23,55,51,2,'#76402840');
        path('M-28 -27H27V12L16 24H-28Z',fill,'#af7953',2.2);
        path('M15 23V12H26Z',WHITE,'#af7953',1.6);
        line('M-18 -13H12M-18 -4H-4 M3 -4H17 M-17 5H4','#91543377',2.6);
      });
    }
    if(i===0){
      note(24,470,-.24,'#ffec9b');paperBall(23,524,1,.3);
      local(50,344,-.14,.83,()=>{
        rect(-25,-23,59,48,2,'#6c43353b');
        rect(-28,-27,59,47,1,'#ffea75','#805238',2.4);
        line('M-18 -3 l4 -13 8 5Q2 -14 8 -10L16 -15 19 -2Q18 12 0 12Q-17 11 -18 -3','#8d5438',2.2);
        dot(-7,0,1.8,INK);dot(6,0,1.8,INK);
        rect(-11,-33,24,11,1,'#fcaf8dcd');
      });
    }
    if(i===1){
      note(295,400,.18,'#ffc3a9');paperBall(431,565,.91,.5);
      local(422,433,.52,.8,()=>{
        line('M-1 -14V12C-1 18 7 18 7 12V-10C7 -21 -7 -21 -7 -10V19','#785643',6);
        line('M-1 -14V12C-1 18 7 18 7 12V-10C7 -21 -7 -21 -7 -10V19','#d5effa',2);
      });
    }
    if(i===2){
      note(355,641,.32,'#fff17d');paperBall(137,651,.75,-.52);
      local(20,627,-.23,1,()=>{
        rect(-43,-27,78,78,1,'#ffe5cb','#bf8051',1.6);
        rect(-44,-31,76,75,1,'#fff7e4','#955f41',2);
        for(let j=0;j<6;j++) rect(-38,-21+j*9,j===4?39:57,3,1.5,'#ceba9e');
      });
    }
  }
  function dirtPatch(i){
    scraps(i);
    const rng=rand(701+i*372), zone=stains[i];
    const syrup='#7a4026', glint='#ffe6aa';
    function drop(x,y,r){
      oval(x,y,r,r*.77,'#98502be0',syrup,r*.22,-.21);
      if(r>3) oval(x-r*.28,y-r*.25,r*.39,r*.16,glint,null,0,-.3);
    }
    function crumb(x,y,s){
      local(x,y,rng()*TAU,s,()=>{
        oval(0,2,6,4,'#60351d55');
        path('M-5 -2L-1 -5L5 -3L4 2L1 5L-5 3Z','#d9843e','#78422a',1.7);
        path('M-4 -2L-1 -4L4 -2L1 1L-4 1Z','#ffcf72');
        dot(1,-2,1,'#9e592e');
      });
    }
    function dust(x,y,s,a){
      local(x,y,a,s,()=>{
        oval(0,6,16,7,'#4c312c48');
        line('M-9 4Q-15 -6 -20 1T-21 6 M6 -5Q18 -1 21 -9 M6 3Q21 4 18 9','#745950',1.4);
        path('M-15 4Q-20 -3 -12 -6Q-10 -14 -3 -10Q5 -17 10 -8Q20 -7 15 2Q19 10 7 8Q4 14 -3 10Q-12 13 -12 7Z',
          gradient(-11,22,'#bcafa2','#857573'),'#614942',1.9);
        line('M-12 3Q-14 -3 -8 -3Q-6 -9 -1 -6Q5 -11 8 -6 M-6 5Q-4 -2 3 1','#e9d9bd',2.4);
        line('M2 8Q7 8 7 4Q13 5 13 0 M-6 1L-9 4','#745950',1.6);
      });
    }
    // A film over the keys, with thicker edges where the liquid has pooled.
    function grease(x,y,a,s){
      local(x,y,a,s,()=>{
        const pool=i===0 ?
          'M-55 3C-54 -9 -33 -4 -34 -13C-35 -22 -22 -24 -11 -20Q0 -15 12 -21C23 -28 41 -25 39 -16C36 -8 53 -11 57 -3Q63 9 40 10C23 11 30 22 11 20C-2 18 -10 30 -24 23Q-29 20 -28 15C-29 8 -57 18 -55 3Z' :
          'M-55 4C-55 -6 -37 -3 -36 -11C-32 -31 -14 -16 -2 -20Q35 -33 39 -16C41 -8 56 -12 57 -2Q58 13 29 9Q21 8 19 21C17 34 -1 22 -11 25Q-31 29 -34 16C-36 8 -54 14 -55 4Z';
        local(0,2,0,1,()=>path(pool,'#3e231d44'));
        path(pool,gradient(-21,44,'#985631ab','#743f27a6'),'#69371fcc',1.9);
        path('M-52 2Q-49 -3 -36 -4Q-26 -6 -31 -13Q-30 -22 -14 -18Q1 -10 14 -18C3 0 -24 -5 -34 1Q-58 10 -52 2 M-9 15Q14 12 19 3Q25 -5 47 -3Q54 -2 52 2Q31 0 24 9Q16 21 -9 15','#d78343a6');
        line('M-47 1L-40 -1 M-27 -14Q-25 -17 -19 -16 M18 -19Q27 -22 31 -19 M42 -5L46 -4',glint,2.8);
        dot(-14,-15,1.5,glint);
        line('M-21 20Q-16 22 -10 19 M38 6Q50 7 53 2',syrup,2.3);
        if(i===1) line('M-6 -17Q-1 -16 4 -19 M10 23Q14 24 15 19',glint,2);
      });
    }
    if(i<2) local(197,492,-.049,1,()=>{
      g.clip(rect(-136,-53,272,103,7,null));
      rect(i===0?-136:0,-53,136,103,0,'#58372a47');
    });
    // Limit fine debris and dulling to the ellipse used for hit testing.
    local(zone.x,zone.y,0,1,()=>{
      g.scale(1,zone.ry/zone.rx);
      const film=g.createRadialGradient(0,0,0,0,0,zone.rx);
      film.addColorStop(0,i===2?'#58403d86':'#4a3027bb');
      film.addColorStop(.68,i===2?'#65534c55':'#59372978');
      film.addColorStop(1,'#65534c00');
      dot(0,0,zone.rx,film);
      for(let n=0;n<43;n++){
        const a=rng()*TAU, r=zone.rx*(.5+rng()*.49);
        dot(r*Math.cos(a),r*Math.sin(a),.7+rng()**2*2.2,n%3?'#603d2cbd':'#796259ae');
      }
    });
    if(i===0){
      grease(129,495,-.21,.98);
      drop(70,502,4);drop(102,465,3);drop(154,519,5);drop(161,524,2);
      dust(96,527,.92,-.35);dust(174,465,.67,.15);
      crumb(80,482,.89);crumb(124,533,.65);crumb(188,506,.98);
    }else if(i===1){
      grease(302,481,.24,.88);
      drop(244,473,5);drop(356,499,4);drop(362,495,2);drop(314,454,3.5);
      dust(314,519,1.09,-.25);dust(265,498,.78,.1);
      crumb(248,494,.74);crumb(290,450,.9);crumb(352,477,.84);
    }else {
      // The broken dark ring and two rims of reflected light indicate a cup spill.
      path('M119 617C131 611 127 600 151 602Q158 604 166 594C180 576 191 603 217 599Q229 597 235 592C246 583 249 599 262 598Q281 597 278 606C276 615 255 608 258 618Q260 627 241 626C225 624 217 636 196 631C181 628 163 650 151 634Q145 624 128 636C116 645 105 625 119 617Z',
        gradient(591,50,'#bc6c38c4','#894222d9'),'#914b26',2.1);
      oval(202,606,50,35,'#994c2228','#874024b8',7,-.16);
      oval(202,606,44,30,null,'#b3632e',1.9,-.16);
      line('M160 589Q178 566 215 571 M253 605Q252 628 217 639 M183 641Q158 638 152 620',syrup,5);
      line('M128 619Q133 608 147 608 M175 585Q189 575 210 577 M218 578L222 579 M186 634Q202 638 218 632 M260 603L268 602',glint,3);
      drop(151,591,4);drop(160,582,2.5);drop(236,572,5);drop(245,576,2.5);
      drop(223,646,4);drop(265,622,3);
      dust(260,638,.86,-.36);crumb(199,649,.72);
    }
  }
  function cutStroke(layer,a,b,radius){
    const c=layer.getContext('2d');
    c.save();
    c.globalCompositeOperation='destination-out';
    c.lineWidth=radius*2; c.lineCap='round'; c.strokeStyle='#000';
    c.beginPath(); c.moveTo(a.x,a.y); c.lineTo(b.x,b.y); c.stroke();
    c.restore();
  }
  function rebuildDirt(){
    dirt=stains.map((_,i)=>layer(()=>dirtPatch(i)));
    cutStroke(dirt[0],firstPass.a,firstPass.b,firstPass.radius);
  }

  function surface(){
    dirt.forEach((layer,i)=>{
      const {x,y,rx,ry}=stains[i], age=t-clearAt[i];
      if(state.zones[i].value<1){
        showLayer(layer);
        return;
      }
      if(age<.21){
        g.save();
        g.globalAlpha=1-easeOut(age/.21);
        showLayer(layer);
        g.restore();
      }
      if(state.stage==='focus' && t>ringAt+.6) return;
      local(x,y,0,1,()=>{
        const shine=clamp(age/.7);
        if(shine<1){
          const glow=g.createRadialGradient(0,0,0,0,0,rx*1.25);
          glow.addColorStop(0,'#ffffe3ba');glow.addColorStop(1,'#fffde700');
          g.save();
          g.globalAlpha=Math.sin(shine*Math.PI);
          oval(0,0,rx*1.25,ry*1.2,glow);
          g.clip(oval(0,0,rx,ry,null));
          local(mix(-rx-60,rx+60,shine),0,.5,1,()=>{
            rect(-16,-90,30,180,0,'#fffef9ab');
            rect(23,-90,7,180,0,'#ffffffaa');
          });
          g.restore();
        }
        const fade=state.stage==='focus'?clamp((ringAt+.6-t)/.6):1;
        const pulse=clamp(Math.sin(age*3.7));
        spark(-rx*.61,-ry*.46,(5+7*pulse)*fade,WHITE,'#da8f31',1.6);
        spark(rx*.48,ry*.29,(9-4*pulse)*fade,'#ffed78',WHITE,1.9);
      });
    });
  }

  // The HTML hit target is stationary. Only the painted key moves.
  function keycap(id,x,y,w,h,r,fill,side,selected=false){
    const down=selected || pressed===id;
    const top=y+(down?3:hover===id?-2:0);
    rect(x+1,y+7,w,h,r,'#9a522328');
    rect(x,y+4,w,h,r,side,INK,2.6);
    rect(x,top,w,h,r,fill,INK,2.6);
    if(!down){
      line('M'+(x+r*.7)+' '+(top+4)+'h'+(w-r*1.4),'#ffffffa8',2);
    }
    return top+h/2;
  }
  function header(){
    rect(0,0,W,110,0,CREAM);
    paw(36,33,1.02,-.21,'#ff9536',INK,2.2);
    line('M30 41q0 -4 4 -6 M28 24l-1 -1 M39 22v-2 M48 28v-1','#ffe2a2',2);
    if(english) raisedText(title(),65,32,21,INK,225,'left');
    else {
      local(92,32,-.045,1,()=>raisedText('橘工',0,0,28,ORANGE,58));
      raisedText('工位深度清洁',126,32,26,INK,159,'left');
    }
    local(325,31,0,.8,()=>{
      const hot=hover==='sound'||pressed==='sound';
      g.globalAlpha=hot?1:.63;
      dot(0,0,19,hot?'#ffedac':WHITE,INK,2);
      path('M-11 -4H-7L-1 -9Q1 -10 1 -7V8Q1 10 -1 9L-7 4H-11Z',sound?'#ffac3e':'#c6b9a9',INK,2.3);
      line(sound?'M5 -5Q9 0 5 5 M9 -9Q16 0 9 9':'M5 -4L12 4 M5 4L12 -4',INK,2.35);
    });
    local(395,31,0,.83,()=>{
      const hot=hover==='language'||pressed==='language';
      g.globalAlpha=hot?1:.63;
      rect(-41,-19,82,38,19,hot?'#ffedac':WHITE,INK,2);
      dot(-21,0,8.8,null,INK,2.1);
      oval(-21,0,3.6,8.8,null,INK,1.65); line('M-29 0h16',INK,1.7);
      label(tr('EN','中文'),11,0,english?16:18,INK,'center',900,38,.4);
    });

    rect(0,63,W,47,0,'#ffebc7');
    g.setLineDash([5,5]); line('M0 63H450','#d9a467',1.45);g.setLineDash([]);
    rect(0,110,W,6,0,'#633c2529');
    line('M0 110H450',INK,3);
    const complete=shownProgress>=99.5;
    spark(27,87,9.5,complete?MINT:'#ffcb36',INK,1.9);
    spark(39,78,4.8,WHITE,INK,1.55);
    label(tr('清洁度','Clean'),50,86,17,INK,'left',900,53,.46);
    const x=111,y=76,w=mix(148,246,ringMotion()),h=20;
    g.save();
    g.clip(rect(x,y,w,h,10,'#f8dba8'));
    for(let j=-10;j<w;j+=17) line('M'+(x+j)+' 97l11 -22','#ffebc4',7);
    rect(x,y,w,5,0,'#a65e333a');
    const p=w*shownProgress/100;
    if(p>0){
      g.save();
      g.clip(rect(x,y,p,h,9,complete?MINT:ORANGE));
      const offset=complete?0:(t*26)%18;
      for(let j=-26+offset;j<w;j+=18) line('M'+(x+j)+' 96l10 -21',complete?'#9af2c0':'#ffb53f',8);
      line('M111 80h'+w,'#fffbd786',3.4);
      g.restore();
    }
    for(let n=1;n<4;n++){
      const px=x+w*n/4;
      line('M'+px+' 91v4',shownProgress>=25*n?WHITE:'#b98057',2.4);
    }
    g.restore();
    rect(x,y,w,h,10,null,INK,2.35);
    const q=clamp((t-progressAt)/.36);
    const bounce=Math.sin(q*TAU)*(1-q);
    local(x+w+36,86-3*bounce,0,1+.1*bounce,()=>{
      raisedText(Math.round(shownProgress)+'%',0,0,21,complete?TEAL:'#dc5916',60);
    });
  }

  function speech(){
    const dirty=state.stage==='wipe', sort=state.stage==='sort';
    const left=state.zones.filter(z=>z.value<1).length;
    let value, mark;
    if(dirty){
      value=left===3 ? hook() :
        left===2 ? tr('哇，擦得好干净！','Wow, look at it shine!') :
        tr('加油，还剩最后一块！','Just one spot left!');
      mark=left===3 ? '#ffda66' : '#a5efd1';
    }else if(sort){
      value=t-incorrect<1 ? tr('试试另一个箱子吧！','Try the other bin!') :
        [sortText(),tr('收好一个，还剩两样！','Two more to put away!'),tr('还剩最后一样啦！','Just one item left!')][state.sorted.size];
      mark='#ffda66';
    }else{
      value={ready:focusText(),running:tr('专心做一件事就好','One thing at a time.'),
        paused:tr('歇一歇，我等你回来','A little break? I’ll wait.'),
        done:tr('做到了！休息一下吧','Great job! Time for a break')}[state.timer];
      mark='#a5efd1';
    }
    const nod=Math.sin(Math.PI*clamp((t-jumpAt)/.36));
    local(217,155+Math.sin(t*2)*1.4-2*nod,-.014,1+.034*nod,()=>{
      const d='M-126 -26H126Q147 -26 147 -5V4Q147 26 126 26H111L117 41Q118 45 113 43L86 26H-126Q-147 26 -147 4V-5Q-147 -26 -126 -26Z';
      local(0,4,0,1,()=>path(d,'#508e7966'));
      path(d,WHITE,INK,2.95);
      const end=Math.min(113,english?value.length*4.75:value.length*11)-1;
      line('M'+(end-99)+' 10q40 -3 94 0',mark,8.3);
      label(value,0,-1,english?18.5:22.7,INK,'center',900,264,.72);
    });
    if(dirty && mood==='mess'){
      local(349,208,-.05+Math.sin(t*3)*.08,1,()=>{
        line('M-18 4C-16 -10 8 -14 9 -7C12 1 -19 8 -14 -2C-8 -12 18 -11 14 -3C11 4 -11 9 -6 1Q0 -6 21 -2',INK,2.55);
      });
    }else{
      spark(357,206,8+Math.sin(t*5)*2);spark(375,212,4.5,WHITE,INK,1.6);
    }
  }

  function sponge(x,y,a,s){
    local(x,y,a,s,()=>{
      // Green scrub pad underneath a soft yellow sponge.
      rect(-27,-14,54,35,8,'#48baa0',INK,2.8);
      rect(-27,-18,54,32,8,'#ffaf25',INK,2.45);
      rect(-27,-22,54,29,8,'#ffe367',INK,2.4);
      line('M-21 -13Q-21 -17 -16 -17H3','#fff5a2',3);
      for(const [px,py,r] of [[-16,-5,3],[-3,-10,2],[5,-3,2.8],[17,-14,3.2],[19,-3,1.3],[-6,0,1.5]]){
        dot(px,py,r,'#f5a328');
      }
      path('M-26 14Q-37 13 -31 4Q-29 1 -26 1Q-24 -11 -15 -7Q-11 -6 -11 -2Q-2 -4 -3 3Q4 8 -4 12Z','#e3fbfc',INK,2);
      line('M-21 7Q-18 1 -14 2','#8fd3e6',2.6);
      dot(-30,-12,4.1,WHITE,INK,1.9);dot(-22,-20,2.9,WHITE,INK,1.7);
    });
  }
  function wipeBar(){
    const coffee=state.zones[0].value===1 && state.zones[1].value===1;
    const reach=coffee? (english?108:76) : 170;
    local(225,752,0,1,()=>{
      line('M'+(coffee?-56:english?9:28)+' 9q46 -4 '+(coffee?112:english?129:105)+' 0','#a0efd1',10);
      label(instruction(),0,-2,english?20:24,INK,'center',900,reach*2-21,.65);
      for(const sign of [-1,1]){
        spark(sign*(reach+9),-2,10,'#ffca42',INK,2);
        spark(sign*(reach+20),-13,4.4,WHITE,INK,1.5);
      }
    });
  }

  function toolbar(){
    const focus=state.stage==='focus';
    const shift=state.stage==='wipe'?0:focus?1:smooth(clamp((t-stageAt)/.38));
    const open=focus?easeOut(clamp((t-ringAt-.15)/.45)):0;
    const top=707-26*shift;
    if(open<1){
      rect(0,top-5,W,6,0,'#88451925');
      rect(0,top,W,H-top,0,CREAM);
      line('M0 '+top+'H450',INK,3);
      if(shift<1) local(-W*shift,0,0,1,()=>{
        g.globalAlpha=1-shift;
        wipeBar();
      });
      if(shift>0) local(W*(1-shift),0,0,1,()=>{
        g.globalAlpha=shift*(1-open);
        sortBar();
      });
    }
    if(focus) focusBar(open);
  }

  function drawProp(i,x,y,angle,size=1,raised=false){
    const item=clutter[i];
    const shadowW=[54,40,64][i];
    const bump=[51,51,25][i];
    oval(x+4,y+(bump+(raised?12:0))*size,shadowW*size,12*size,'#9648284a');
    local(x,y,angle,size,()=>drawClutter(g,item.kind,state.stage==='wipe'));
  }
  function sortBar(){
    const shake=t-incorrect<.35?4*Math.sin((t-incorrect)*50):0;
    bins.forEach((b,i)=>{
      const target=drag && clutter[drag.index].bin===i;
      const match=target && state.nearBin(drag.index,drag.p);
      const age=clamp((t-justSorted[i])/.45);
      const size=1+.075*Math.sin(11*age)*(1-age)**2+(match ? .035 : 0);
      const tint=i?'#b0e9d5':'#ffd3bc';
      const accent=i?'#4cc0ad':'#f3785e';
      const total=i?1:2;
      const count=clutter.filter((item,k)=>item.bin===i&&state.sorted.has(k)).length;
      local(b.x+shake,b.y,0,size,()=>{
        rect(-99,-25,198,59,15,accent,INK,2.8);
        rect(-99,-30,198,59,15,match?'#fff7ad':tint,INK,2.8);
        if(target){
          g.setLineDash([6,6]);g.lineDashOffset=-t*34;
          rect(-93,-24,186,47,11,null,i?'#16725e':'#c24d26',2.5);
          g.setLineDash([]);
        }
        local(-54,2,target?Math.sin(t*8)*.085:0,.78,()=>{
          if(i){
            path('M-28 -16L-23 17Q-23 23 -16 23H17Q22 23 22 17L27 -16Z','#50c6bb',INK,2.7);
            rect(-29,-20,57,14,4,WHITE,INK,2.7);
            rect(-25,-17,49,8,3,'#417168',INK,2.1);
            rect(-12,0,24,13,3,WHITE,INK,1.8);
            line('M-5 6H5','#a77855',2.2);
          }else{
            path('M-19 -11L-16 18Q-16 24 -9 24H9Q15 24 16 18L19 -11Z','#fb8261',INK,2.7);
            line('M-9 -3L-7 15 M8 -3L6 15 M0 -3V15','#a74a38',2.5);
            oval(0,-11,20,5,'#923c2b',INK,2.6);
            local(-3,target?-26:-21,target?-.32:-.14,1,()=>{
              rect(-8,-10,16,8,3,'#ffafa2',INK,2.6);
              rect(-24,-5,48,9,4,'#ff9c80',INK,2.6);
            });
          }
        });
        label(i?tr('收纳盒','Storage'):tr('垃圾桶','Trash'),25,-11,19,INK,'center',900,99,.6);
        if(count===total){
          dot(25,12,10,TEAL,INK,1.7);
          line('M20 12l4 4 7 -8',WHITE,2.6);
        }else{
          label(count+' / '+total,25,12,16,INK,'center',800,65,.4);
        }
      });
    });
  }
  function tomato(x,y,scale){
    local(x,y,0,scale,()=>{
      path('M0 -10C-26 -22 -26 16 0 16C25 16 26 -21 0 -10Z','#ff7153',INK,2.4);
      path('M-13 -14L-4 -13L-2 -20L4 -13L13 -15L7 -9L10 -5L2 -7L-2 -3L-4 -8L-12 -7L-8 -11Z','#77c977',INK,1.9);
      line('M-12 -3L-13 0',WHITE,3);
    });
  }
  function ringMotion(){
    return state.stage==='focus'?smooth(clamp((t-ringAt)/.73)):0;
  }
  function timerRing(){
    const q=ringMotion(), detail=smooth(clamp((q-.4)/.6));
    const x=mix(386,225,q), y=mix(86,447,q);
    const w=mix(51,111,q), h=mix(16,111,q);
    const lit=clamp((shownProgress-initialProgress)/(100-initialProgress));
    const ink=q===1||lit===1?INK:
      'rgb('+[93-10*lit,92-40*lit,94-51*lit].map(Math.round).join(',')+')';
    if(q>0){
      g.save();
      g.globalAlpha=.33*q;
      rect(0,260,W,430,0,gradient(260,210,'#fff6db00','#ffefbf'));
      g.restore();
    }
    local(x,y,0,1,()=>{
      if(q>0){
        const glow=g.createRadialGradient(0,0,0,0,0,181);
        glow.addColorStop(0,'#fffaab');glow.addColorStop(.5,'#fffab7cf');glow.addColorStop(1,'#fffadd00');
        g.save(); g.globalAlpha=q; dot(0,0,181,glow); g.restore();
      }
      const rim=lit>.98||q>0?INK:lit>0?'#b36b26':'#888481';
      const lw=mix(2,3.2,q);
      rect(-w,-h+2+4*q,w*2,h*2,h,lit>0?'#db9251':'#c6c1b7',rim,lw);
      const face=rect(-w,-h,w*2,h*2,h,WHITE);
      if(q<1){
        g.save();
        g.clip(face);
        g.globalAlpha=1-q;
        rect(-w,-h,w*2,h*2,0,'#eeece9');
        if(lit>0) rect(-w,-h,w*2*lit,h*2,0,'#ffcf62');
        line('M-39 -11H37','#ffffffa8',2.2);
        g.restore();
      }
      paint(face,null,rim,lw);
      if(q<.45){
        local(-32,0,0,1,()=>{
          g.globalAlpha=1-q/.45;
          line(lit>.98?'M-4 1V-5a4.3 4.3 0 0 1 8.6 0':'M-4 1V-4a4 4 0 0 1 8 0V1',ink,2.4);
          rect(-7,-2,14,11,3,ink);
          dot(0,2.8,1.65,WHITE); line('M0 3v2',WHITE,1.5);
        });
      }
      if(detail>0) local(0,0,0,h/111,()=>{
        g.globalAlpha=detail;
        timerDial();
      });
      const time=timeCode(state.remaining);
      const size=mix(21,52,q), dx=10*(1-q);
      if(q===1) raisedText(time,0,-1,size,INK,158);
      else label(time,dx,-q,size,ink,'center',900,mix(63,158,q),.5);
    });
    if(detail>0) for(const [dx,dy,r] of [[-123,-59,11],[-147,-30,6],[127,-32,8],[123,74,13],[146,47,5],[-122,77,6]]){
      spark(x+dx,y+dy,r*detail*(.88+Math.sin(t*4+dy)*.18),WHITE,'#ee9023',2.4);
    }
  }
  function timerDial(){
    dot(0,0,97,null,'#f1dbbd',13);
    if(state.remaining>0){
      const progress=new Path2D();
      progress.arc(0,0,97,-Math.PI/2,TAU*(state.remaining/SESSION_MS-.25));
      paint(progress,null,state.timer==='paused'?'#e39f42':ORANGE,13);
      const angle=TAU*(state.remaining/SESSION_MS-.25);
      dot(97*Math.cos(angle),97*Math.sin(angle),6.2,'#fff6c5',INK,2.2);
    }
    for(let i=0;i<60;i++) {
      local(0,0,i*TAU/60,1,()=>{
        line(i%5?'M0 -85v2':'M0 -85v5',i%5?'#eed7b5':'#bd9165',i%5?1.4:2.5);
      });
    }
    const done=state.timer==='done';
    if(done){
      dot(0,-46,16,'#64d59e',INK,2.5);line('M-8 -47l6 7 11 -13',WHITE,4);
    }else tomato(0,-46,.9);
    const desc=state.timer==='ready' ? (state.goal===null?tr('番茄钟','Pomodoro'):goals()[state.goal]) :
      done?tr('已完成','Complete'):state.timer==='running'?tr('专注中','In focus'):tr('已暂停','Paused');
    label(desc,0,45,18,'#b8491b','center',900,124,.46);
  }
  function goalIcon(i,x,y){
    local(x,y,0,1,()=>{
      if(i===0){
        path('M-6 -8H6Q11 -8 11 -3V2Q11 7 6 7H-2L-8 11V6Q-11 5 -11 1V-3Q-11 -8 -6 -8Z','#88d9bb',INK,2);
        for(let k=-1;k<=1;k++) dot(k*5,0,1.37,INK);
      }else if(i===1){
        path('M-1 -12C12 -6 12 11 0 11C-8 11 -13 4 -7 -6L-5 -2Q1 -5 -1 -12Z','#ff7155',INK,2.1);
        path('M0 0Q-8 9 0 9Q7 9 0 0Z','#ffde68');
      }else{
        rect(-12,-9,24,16,2,'#ffab68',INK,2);
        line('M0 8V12 M-5 12H5 M-5 2V0 M0 2V-2 M5 2V-5',INK,2);
      }
    });
  }
  function focusBar(open){
    if(!open) return;
    const ready=state.timer==='ready';
    const running=state.timer==='running', done=state.timer==='done';
    local(0,222*(1-open),0,1,()=>{
      rect(-3,578,456,245,23,CREAM,INK,3.2);
      if(ready){
        const prompt=tr('选择本次专注目标','Choose one focus goal');
        label(prompt,225,605,18,INK,'center',900,243,.55);
        for(const sign of [-1,1]) spark(225+sign*(english?130:96),605,6,'#ffbf3b',INK,1.5);
        goals().forEach((name,i)=>{
          const id='goal'+i, selected=i===state.goal;
          const bump=selected ? .055*Math.sin(clamp((t-selectedAt)*4)*Math.PI) : 0;
          local(86+139*i,648,(i-1)*.024,1+bump,()=>{
            const h=keycap(id,-64,-20,128,39,13,selected?'#ffde74':hover===id?'#fff3ba':WHITE,
              selected?ORANGE:'#dfbd8e',selected);
            goalIcon(i,english?-45:-37,h);
            label(name,15,h,english?14.6:18,INK,'center',900,english?87:77,.38);
          });
        });
      }else{
        label(done?tr('完成目标','Goal complete'):tr('当前专注目标','Current goal'),225,605,18,'#a05f3a','center',900,260,.4);
        local(225,647,-.018,1,()=>{
          rect(-112,-17,224,40,13,'#d8ae75',INK,2.4);
          rect(-112,-21,224,40,13,WHITE,INK,2.4);
          goalIcon(state.goal,english?-87:-63,0);
          label(goals()[state.goal],8,0,22,INK,'center',900,english?136:109,.8);
          if(running) for(let i=0;i<3;i++) dot((english?82:70)+i*9,2+Math.sin(t*6-i)*3,2.55,ORANGE);
        });
      }
      const active=state.goal!==null;
      const fill=active?(hover==='start'?'#ffca4d':'#ffac36'):'#f1e4cb';
      const color=active?INK:'#886e56';
      const mid=keycap(active?'start':null,57,690,336,48,17,fill,active?ORANGE:'#ceaf8f');
      const ix=225-(english?(done?104:68):(done?106:running?39:63));
      if(running){
        rect(ix-6,mid-8,5,16,2,INK);rect(ix+3,mid-8,5,16,2,INK);
      }else path('M'+(ix-5)+' '+(mid-9)+'l15 9 -15 9Z',color,color,2.6);
      label(startText(),240,mid,21,color,'center',900,(240-ix-16)*2,.7);
      const col=hover==='replay'?'#d25913':'#865033';
      const y=pressed==='replay'?769:hover==='replay'?765:767;
      if(hover==='replay') rect(121,y-13,208,27,13,'#ffe3af');
      local(english?140:133,y,0,1,()=>{
        line('M-7 -1A7 7 0 1 1 -6 4 M-8 -7L-7 0L-1 -2',col,2.2);
      });
      label(replayText(),239,y,15.5,col,'center',800,225,.25);
    });
  }

  // Short synthesized effects. Audio is only unlocked by a real user gesture.
  let audio=null;
  function unlockAudio(){
    if(!sound) return;
    try{
      const Audio=window.AudioContext||window.webkitAudioContext;
      if(!Audio) return;
      if(!audio) audio=new Audio();
      if(audio.state==='suspended') audio.resume().catch(()=>{});
    }catch{ audio=null; }
  }
  function tone(freq,duration=.13,vol=.06,type='sine',pitch=1,delay=0){
    if(!sound||!audio||audio.state!=='running') return;
    const node=audio.createOscillator(), gain=audio.createGain();
    const now=audio.currentTime+delay;
    node.type=type;
    node.frequency.setValueAtTime(freq,now);
    node.frequency.exponentialRampToValueAtTime(freq*pitch,now+duration);
    gain.gain.setValueAtTime(.0001,now);
    gain.gain.exponentialRampToValueAtTime(vol,now+.008);
    gain.gain.exponentialRampToValueAtTime(.0001,now+duration);
    node.connect(gain); gain.connect(audio.destination);
    node.start(now); node.stop(now+duration+.01);
  }
  function swish(){
    if(t-lastScrub<.09 || !audio || !sound || audio.state!=='running') return;
    lastScrub=t;
    const n=Math.floor(audio.sampleRate*.11),buf=audio.createBuffer(1,n,audio.sampleRate);
    const data=buf.getChannelData(0);
    for(let i=0;i<n;i++) data[i]=(Math.random()-.5)*Math.sin(Math.PI*i/n)*.085;
    const src=audio.createBufferSource(),filter=audio.createBiquadFilter();
    src.buffer=buf;filter.type='bandpass';filter.frequency.value=1350+Math.random()*1800;
    src.connect(filter);filter.connect(audio.destination);src.start();
  }
  function chime(chord){
    chord.forEach((hz,i)=>tone(hz,.37,.069,'sine',1,i*.08));
  }
  function burst(x,y,count,stain=false,spreadScale=1){
    const palette=['#ffe45c','#ff9353','#fcfff2','#80ddcd','#fe866e'];
    for(let i=0;i<count;i++){
      const angle=TAU*Math.random(), force=(stain?100:135)+Math.random()*230;
      const bit=stain && i%3===0;
      const spread=stain?Math.random()*42:Math.random()*13;
      effects.push({x:x+Math.cos(angle)*spread, y:y+Math.sin(angle)*spread*.55,
        born:t, duration:.36+.46*Math.random(),
        vx:Math.cos(angle)*force*spreadScale,vy:(Math.sin(angle)*force*.77-133)*spreadScale,
        r:2.3+Math.random()*6,rotation:Math.random()*TAU,
        type:bit?'crumb':i%4===0?'star':i%2?'paper':'bubble',
        color:bit?(i%2?'#b06c3d':'#e4a359'):palette[i%5]});
    }
  }
  function bubble(x,y,r){
    dot(x,y,r,'#acf4f9af',WHITE,1.65);
    oval(x-r*.24,y-r*.32,r*.28,r*.15,WHITE,null,0,-.55);
  }

  // Queue each crossing. A single long swipe can pass 25% and 50% in one frame.
  function animateProgress(dt){
    const before=shownProgress;
    shownProgress=mix(before,state.progress,1-Math.exp(-10*dt));
    if(Math.abs(shownProgress-state.progress)<.12) shownProgress=state.progress;
    if(Math.round(before)!==Math.round(shownProgress) && t-progressAt>.32) progressAt=t;
    for(const mark of [25,50,75,100]){
      if(Math.round(before)<mark && Math.round(shownProgress)>=mark) milestones.push({mark});
    }
    if(milestones[0]?.born!==undefined && t-milestones[0].born>.81) milestones.shift();
    const badge=milestones[0];
    if(badge && badge.born===undefined){
      badge.born=progressAt=t;
      burst(157,275,badge.mark===100?27:16,false,.54);
      tone(659+badge.mark*4,.22,.036,'sine',1.5);
    }
  }
  function milestoneBadge(){
    if(!milestones.length) return;
    const {mark,born}=milestones[0];
    const age=t-born, full=mark===100;
    const s=spring(age/.45)*(1-smooth(clamp((age-.6)/.21)));
    if(s<.01) return;
    local(157,280-14*easeOut(clamp(age/.81)),-.065,s,()=>{
      rect(-59,-22,118,49,15,full?MINT:'#f4a341',INK,2.6);
      rect(-59,-26,118,49,15,WHITE,INK,2.6);
      dot(-35,-1,16,full?MINT:'#ffca47',INK,2.2);
      if(full) line('M-43 -1l6 6 10 -12',WHITE,3.8);
      else paw(-35,-2,.57,-.18,INK,null);
      label(mark+'%',18,-2,26,full?TEAL:'#da5916','center',900,67,.8);
      spark(56,-24,10,'#fff264',INK,2);
      spark(-55,21,7,WHITE,INK,1.7);
    });
  }
  function particles(){
    effects=effects.filter(bit=>t-bit.born<bit.duration);
    for(const bit of effects){
      const age=t-bit.born, f=age/bit.duration;
      const x=bit.x+bit.vx*age, y=bit.y+bit.vy*age+380*age*age;
      local(x,y,bit.rotation+age*7,1-f*f,()=>{
        const r=bit.r;
        if(bit.type==='star') spark(0,0,r*1.8,'#fff57d','#cf7d23',1.3);
        if(bit.type==='bubble') bubble(0,0,r);
        if(bit.type==='paper') rect(-r/2,-r,r,2*r,1,bit.color);
        if(bit.type==='crumb'){
          g.scale(r/7,r/7);
          path('M-8 -4L-1 -9L2 -5L8 -6L10 2L-4 6Z',bit.color,'#69371f',1.45);
          line('M-4 -3l3 -2','#ffd985',2);
        }
      });
    }
    tags=tags.filter(tag=>t-tag.born<1.19);
    for(const {index,born} of tags){
      const f=(t-born)/1.19;
      // Each tag travels up its own lane, even during one continuous swipe.
      const x=[90,360,225][index],y=stains[index].y-47-(index===1?60:109)*easeOut(f);
      const s=Math.min(1,f*9)+.14*Math.sin(clamp(f*3)*Math.PI);
      local(x,y,index===1 ? .075 : -.07,s,()=>{
        g.globalAlpha=clamp((1-f)*5);
        rect(-59,-19,118,40,13,'#ac532e88');
        rect(-59,-23,118,40,13,WHITE,INK,2.5);
        goalIcon(index,-40,-3);
        label(goals()[index],12,-3,english?14:18,INK,'center',900,80,.4);
        if(f>.32) line('M-25 2l'+(73*clamp((f-.32)*5))+' -9','#ed593e',3.5);
        spark(55,-19,7,WHITE,'#ec9a37',2);
      });
    }
  }
  function glove(x,y,down=false,scale=1){
    local(x,y,-.28,scale*(down ? .89 : 1),()=>{
      const d='M-7 30L-7 2C-7 -7 6 -7 6 2V16C9 11 16 12 17 17C20 13 27 16 27 20C32 18 38 22 37 28L36 37Q35 44 30 49V54H1V49Q-3 47 -9 39L-17 28C-22 20 -13 16 -7 24Z';
      local(1,4,0,1,()=>path(d,'#6a37295c'));
      path(d,WHITE,INK,2.8);
      path('M-8 37Q6 50 34 39L30 48V53H2V49Z','#f1dcc6');
      line('M6 16V23 M17 17V23 M27 20V25',INK,2.45);
      rect(-1,49,33,9,4,'#ffcc47',INK,2.6);
    });
  }
  function cleanGlimmer(){
    const pulse=Math.sin(t*4);
    line('M84 503Q112 497 152 497','#a5ffee91',4.2);
    line('M86 501Q109 498 127 498',WHITE,1.9);
    spark(95,501,10+1.5*pulse,WHITE,'#31bca4',1.7);
    spark(107,494,4.5,'#fff073',WHITE,1.6);
    spark(137,523,6-pulse,'#feef7a',WHITE,1.7);
    spark(152,500,5+pulse,WHITE,'#2ca795',1.25);
  }
  function swipeHint(x,y,scale){
    const beat=Math.sin(t*3.9);
    local(x,y,0,scale,()=>{
      line('M-30 7Q44 -53 115 -29','#abffff5c',22);
      line('M-39 11Q41 -47 111 -24','#edfffcb0',3);
      line('M-34 5Q21 -52 76 -46','#ffffffca',2.6);
      line('M-29 15Q33 -28 83 -27','#a9fffadb',2.3);
      local(3*beat,0,0,1,()=>{
        const arrow='M13 -10Q61 -62 109 -41L112 -53L136 -23L99 -18L104 -30Q68 -48 13 -10Z';
        local(0,2,0,1,()=>path(arrow,'#61352173','#61352173',8));
        path(arrow,WHITE,WHITE,7);
        path(arrow,gradient(-47,30,'#ffdc39','#ff8717'),'#783615',2.6);
        line('M61 -39Q86 -46 108 -35 M114 -43l10 12','#fff7ac',2.5);
      });
      const glow=g.createRadialGradient(0,0,10,0,0,54+3*beat);
      glow.addColorStop(0,'#fff672');glow.addColorStop(.52,'#fff586dc');glow.addColorStop(1,'#fff74900');
      dot(0,0,58,glow);
      local(4*beat,-3*beat,-.28+.06*beat,1.14+.04*beat,()=>{
        rect(-28,-23,56,46,9,WHITE,WHITE,5);
        sponge(0,0,0,1);
      });
      bubble(-31,-22,4.8); bubble(-20,-32,3.2);
      spark(34,12,8+beat,WHITE,'#e58c18',1.6);
    });
  }
  function hints(){
    if(pointer || state.stage==='focus') return;
    const idle=t-lastAction;
    if(state.stage==='wipe'){
      if(state.progress===initialProgress){
        cleanGlimmer();
        swipeHint(201,504,1);
      }else if(!auto && idle>1.2){
        const z=stains[state.zones.findIndex(zone=>zone.value<1)];
        swipeHint(z.x-42,z.y+12,.78);
      }
    }else if(!auto && idle>1.17){
      const first=clutter.find((_,i)=>!state.sorted.has(i));
      if(!first) return;
      const p=clamp(((idle-1.17)%3)/1.65);
      if(p>=1) return;
      const bin=bins[first.bin];
      g.save();
      g.globalAlpha=clamp(Math.min(p*6,(1-p)*6));
      const x=mix(first.x,bin.x,p),y=mix(first.y,bin.y,p);
      g.setLineDash([6,8]);
      const d='M'+first.x+' '+first.y+' L'+bin.x+' '+bin.y;
      line(d,INK,7);line(d,WHITE,4);g.setLineDash([]);
      glove(x,y,false,.86);
      g.restore();
    }
  }

  // Pointer handling and demo playback share the same hit tests and transitions.
  function erase(a,b){
    if(state.stage!=='wipe') return;
    const old=state.progress;
    const cleared=state.wipe(a,b);
    const dist=Math.hypot(b.x-a.x,b.y-a.y);
    if(dist>0){
      for(let i=0;i<stains.length;i++){
        if(clearAt[i]>=0 || !swept(stains[i],a,b,179)) continue;
        cutStroke(dirt[i],a,b,brushRadius);
      }
      if(b.y>330 && b.y<700){
        swish();wipedAt=t;
        // Sample along the stroke so quick pointer movements still leave foam.
        const n=Math.min(18,Math.ceil(dist/13));
        for(let j=1;j<=n;j++){
          const x=mix(a.x,b.x,j/n), y=mix(a.y,b.y,j/n);
          if(y<330) continue;
          cursorTrail.push({x,y:y+(Math.random()-.5)*35,born:t,r:4+Math.random()*7,star:Math.random()<.22});
        }
        if(cursorTrail.length>42) cursorTrail.splice(0,cursorTrail.length-42);
      }
      wipeDir=clamp((b.x-a.x)*.012,-.24,.24);
    }
    if(state.progress!==old && !cleared.length) burst(b.x,b.y,3,true);
    for(const index of cleared){
      clearAt[index]=t;
      const pos=stains[index];
      burst(pos.x,pos.y,27,true);
      tags.push({index,born:t});
      const n=state.zones.filter(z=>z.value===1).length;
      tone(225+n*80,.19,.11,'triangle',2.6);
      tone(658+n*120,.35,.06,'sine',1.12,.065);
      jumpAt=t;
    }
    if(state.stage==='sort'){
      stageAt=t;lastAction=t;refresh();
      chime([659,784,988]);
    }else if(cleared.length) refresh();
  }
  function press(p){
    lastAction=t;
    if(state.stage==='wipe'){
      pointer={...p,kind:'wipe',moved:false};
    } else if(state.stage==='sort'){
      const index=state.pick(p);
      if(index<0) return;
      flights=flights.filter(f=>f.index!==index);
      pointer={...p,kind:'sort'};
      drag={index,p,dx:clutter[index].x-p.x,dy:clutter[index].y-p.y,snapAt:null};
      tone(330,.12,.06,'sine',1.47);
    }
  }
  function move(p){
    if(!pointer) return;
    lastAction=t;
    if(pointer.kind==='wipe'){
      if(!pointer.moved && Math.hypot(pointer.x-p.x,pointer.y-p.y)<3) return;
      pointer.moved=true;
      erase(pointer,p);
    }else if(drag){
      drag.p=p;
      drag.snapAt=state.nearBin(drag.index,p)?(drag.snapAt??t):null;
    }
    pointer.x=p.x;pointer.y=p.y;
  }
  function dragPos(){
    const {index,p,dx,dy}=drag;
    const dest=bins[clutter[index].bin];
    const magnet=drag.snapAt===null?0:spring((t-drag.snapAt)/.36);
    return {x:mix(p.x+dx*.58,dest.x,.8*magnet),y:mix(p.y+dy*.58-21,dest.y-12,.8*magnet),size:1.08-magnet*.49};
  }
  function release(p,cancel=false){
    if(!pointer) return;
    if(!cancel) move(p);
    if(drag){
      const {index}=drag;
      const from=dragPos(), binIndex=clutter[index].bin, target=bins[binIndex];
      const success=!cancel && state.drop(index,p);
      flights.push({index,from,to:success?target:clutter[index],born:t,success});
      if(success){
        burst(target.x,target.y-10,22); justSorted[binIndex]=t; jumpAt=t;
        tone(590,.23,.1,'triangle',.39);tone(910,.2,.065,'sine',1.5,.11);
        if(state.stage==='focus'){
          stageAt=t; ringAt=t+.25;
          chime([523,659,784,1047]);
          burst(120,467,28);burst(338,464,28);
        }
        refresh();
      }else if(!cancel && p.y>=681){
        incorrect=t; tone(186,.17,.07,'triangle',.72);
      }
    }
    drag=null;pointer=null;lastAction=t;
  }

  function items(){
    if(state.stage==='focus') return;
    clutter.forEach((item,i)=>{
      if(state.sorted.has(i) || i===drag?.index || flights.some(f=>f.index===i)) return;
      const active=state.stage==='sort';
      const lift=active?easeOut(clamp((t-stageAt)/.32)):0;
      const dy=lift*(-6-3*Math.sin((t-stageAt)*4+i*2));
      if(active){
        const pulse=Math.sin(t*4+i)*.06;
        g.save();g.globalAlpha=lift;g.setLineDash([7,7]);g.lineDashOffset=t*25;
        oval(item.x,item.y+dy,(item.w-3)*(1+pulse),item.h*(1+pulse),'#fffbb64a','#fffee9',3);
        g.restore();
        spark(item.x+item.w*.63,item.y-item.h*.83+dy,(8+pulse*22)*lift,WHITE,'#bf6c17',2.2);
      }
      drawProp(i,item.x,item.y+dy,item.angle);
    });
  }
  function movingItems(){
    flights=flights.filter(f=>t-f.born<.33);
    for(const f of flights){
      const age=(t-f.born)/.33, q=f.success?easeOut(age):spring(age);
      const size=f.success ? f.from.size*(1+.19*Math.sin(age*TAU))*(1-smooth(age)) : mix(f.from.size,1,q);
      drawProp(f.index,mix(f.from.x,f.to.x,q),mix(f.from.y,f.to.y,q)-Math.sin(age*Math.PI)*15,
        clutter[f.index].angle+(f.success?age*1.3:0),size);
    }
    if(drag){
      const p=dragPos();
      drawProp(drag.index,p.x,p.y,clutter[drag.index].angle*.45,p.size,true);
    }
    cursorTrail=cursorTrail.filter(v=>t-v.born<.43);
    for(const d of cursorTrail){
      const q=1-(t-d.born)/.43;
      const y=d.y-29*(1-q);
      if(d.star) spark(d.x,y,11*q,'#fff69a',WHITE,1.6*q);
      else bubble(d.x,y,d.r*q);
    }
    if(pointer?.kind==='wipe'&&state.stage==='wipe'){
      sponge(pointer.x,pointer.y,-.23+wipeDir,1.24);
    }
  }

  const buttons={};
  const areas={
    sound:[301,10,48,50],language:[354,10,82,50],
    goal0:[21,623,130,52],goal1:[160,623,130,52],goal2:[299,623,130,52],
    start:[56,685,338,60],replay:[90,748,270,40]
  };
  function refresh(){
    const focus=state.stage==='focus';
    const labels={sound:sound?tr('关闭音效','Mute sound'):tr('打开音效','Enable sound'),
      language:tr('Switch to English','切换为中文'),start:startText(),replay:replayText()};
    game.dataset.stage=state.stage;
    document.title=title(); document.documentElement.lang=english?'en':'zh-CN';
    game.setAttribute('aria-label',title());
    const desc=state.stage==='wipe'?instruction():focus?focusText():sortText();
    canvas.tabIndex=focus?-1:0;
    canvas.setAttribute('aria-label',desc+(focus?'':tr('，也可按空格或回车逐个清理',' or press Space or Enter to clean each item')));
    const timerStatus={running:tr('正在专注','In focus'),paused:tr('已暂停','Paused'),done:tr('专注完成','Session complete')};
    status.textContent=focus && state.goal!==null ?
      (timerStatus[state.timer]||tr('已选目标','Selected'))+' '+goals()[state.goal] : desc+' '+state.progress+'%';
    for(const [id,button] of Object.entries(buttons)){
      const goal=id.startsWith('goal');
      const index=Number(id.slice(-1));
      button.hidden=id==='sound'||id==='language'?false:!panelReady||(goal&&state.timer!=='ready');
      button.disabled=id==='start'&&state.goal===null;
      button.setAttribute('aria-label',goal?goals()[index]:labels[id]);
      if(goal) button.setAttribute('aria-pressed',String(state.goal===index));
      if(id==='sound') button.setAttribute('aria-pressed',String(sound));
    }
  }
  function replay(){
    previousFrame=layer(()=>showLayer(canvas));
    pointer=drag=demoHand=null; auto=false;
    effects=[];tags=[];flights=[];cursorTrail=[];milestones=[];
    state.reset(); panelReady=false; rebuildDirt();
    hover=pressed=''; jumpAt=incorrect=selectedAt=wipedAt=progressAt=-10;
    clearAt.fill(-10);
    stageAt=lastAction=t; justSorted=[-10,-10];
    shownProgress=state.progress;
    chime([660,494,392]);refresh();
  }
  function activate(id){
    if(id==='language') english=!english;
    else if(id==='sound'){
      sound=!sound;
      if(sound) unlockAudio();
    }else if(id==='replay'){
      replay();return;
    }else if(id==='start'){
      if(state.goal===null) return;
      if(state.timer==='done'){
        state.timer='ready';state.remaining=SESSION_MS;
      }
      state.toggle(Date.now());
      if(state.timer==='running'){
        chime([523,784,1047]);
        burst(225,445,22);
      }
    }else if(id.startsWith('goal')){
      state.choose(Number(id.slice(-1))); selectedAt=t;
    }
    if(id!=='start') tone(520,.16,.06,'sine',1.47);
    refresh();
  }
  function manual(){
    if(auto){
      release(null,true);auto=false;
      demoHand=null;pressed='';
    }
    unlockAudio();
  }
  for(const [id,[x,y,w,h]] of Object.entries(areas)){
    const b=buttons[id]=document.getElementById(id);
    Object.assign(b.style,{left:x/W*100+'%',top:y/H*100+'%',width:w/W*100+'%',height:h/H*100+'%'});
    b.addEventListener('pointerenter',()=>{hover=id;});
    b.addEventListener('pointerleave',()=>{hover='';pressed='';});
    b.addEventListener('pointerdown',()=>{ if(!b.disabled) pressed=id; });
    b.addEventListener('pointerup',()=>{ pressed=''; });
    b.addEventListener('pointercancel',()=>{ pressed=''; });
    b.addEventListener('click',()=>{
      pressed='';
      if(id==='sound'||id==='language') unlockAudio(); else manual();
      activate(id);
    });
  }
  let contact=null;
  function point(e){
    const r=canvas.getBoundingClientRect();
    return {x:(e.clientX-r.left)*W/r.width,y:(e.clientY-r.top)*H/r.height};
  }
  canvas.addEventListener('pointerdown',e=>{
    if(contact!==null || e.button!==0) return;
    manual();
    contact=e.pointerId;
    canvas.setPointerCapture(contact);
    press(point(e));
  });
  canvas.addEventListener('pointermove',e=>{if(e.pointerId===contact) move(point(e));});
  function finish(e){
    if(e.pointerId!==contact) return;
    contact=null;release(point(e),e.type!=='pointerup');
  }
  for(const type of ['pointerup','pointercancel','lostpointercapture']) canvas.addEventListener(type,finish);
  canvas.addEventListener('contextmenu',e=>e.preventDefault());
  canvas.addEventListener('keydown',e=>{
    if((e.key!==' '&&e.key!=='Enter') || contact!==null || e.repeat || state.stage==='focus') return;
    e.preventDefault();manual();
    if(state.stage==='wipe'){
      const z=stains[state.zones.findIndex(v=>v.value<1)];
      press({x:z.x-38,y:z.y});
      release({x:z.x+38,y:z.y});
    }else{
      const item=clutter.find((_,i)=>!state.sorted.has(i));
      press(item);
      release(bins[item.bin]);
    }
  });

  // Timed pointer keyframes, with catch-up for missed frames in a recording.
  const script=[
    [.90,201,504],[1.25,201,504,'down'],[1.8,256,468],
    [2.37,337,481],[2.7,258,530],[3.19,171,626],[3.46,214,608,'up'],
    [4.08,65,404,'down'],[4.82,102,bins[0].y,'up'],
    [5.35,64,609,'down'],[6.01,131,bins[0].y,'up'],
    [6.62,356,610,'down'],[7.24,336,bins[1].y,'up'],
    [8.55,363,648],[9.02,363,648,'goal2'],
    [9.72,226,714],[10.07,226,714,'start'],[10.65,264,789,'end']
  ];
  function demo(){
    while(demoIndex<script.length && script[demoIndex][0]<=t){
      const [,x,y,action]=script[demoIndex++];
      const p={x,y};
      if(action==='down') press(p);
      else if(action==='up') release(p);
      else if(action==='end'){auto=false;demoHand=null;return;}
      else if(action) activate(action);
      else move(p);
    }
    if(!demoIndex||demoIndex>=script.length) return;
    const [a,x0,y0]=script[demoIndex-1], [b,x1,y1]=script[demoIndex];
    const f=smooth(clamp((t-a)/(b-a)));
    demoHand={x:mix(x0,x1,f),y:mix(y0,y1,f)};
    if(pointer) move(demoHand);
  }
  function replaySweep(){
    const q=clamp((t-stageAt)/.44);
    if(q===1 || state.stage!=='wipe'){
      previousFrame=null;
      return;
    }
    // Reveal the reset desk with a foamy edge, keeping both sets of text crisp.
    const y=mix(-60,H+60,smooth(q));
    const edge='M-10 '+(y+26)+'q108 -40 225 -26t245 -26';
    g.save();
    g.clip(path(edge+'V900H-10Z',null));
    showLayer(previousFrame);
    g.restore();
    line(edge,'#7addcf',12);
    line(edge,WHITE,6);
    for(let i=0;i<13;i++){
      const x=10+i*36;
      bubble(x,y+15-x*.08+8*Math.sin(i*5+q*9),5+i%4*2);
    }
  }
  function render(){
    showLayer(layers.scene);
    popups();
    const jump=Math.sin(Math.PI*clamp((t-jumpAt)/.32))*7;
    oval(365,402,72-jump,13,'#98492847');
    oval(365,402,57-jump,9,'#82342440');
    const nextMood=state.stage==='wipe'?(t-wipedAt<.85||state.progress>initialProgress?'scrub':'mess'):
      state.stage==='sort'?'sort':state.timer==='running'?'focus':'clean';
    if(mood!==nextMood){mood=nextMood; moodAt=t;}
    local(287,216-jump,0,1.01,()=>drawJugong(g,t,mood,t-moodAt));
    surface();
    items();
    header();speech();
    timerRing();
    toolbar();
    movingItems();
    particles();
    milestoneBadge();
    hints();
    if(demoHand) glove(demoHand.x,demoHand.y,!!pointer,.94);
    if(previousFrame) replaySweep();
  }
  function frame(now){
    if(startTime===null) startTime=now;
    t=(now-startTime)/1000;
    const dt=t-prev;prev=t;
    if(auto) demo();
    if(state.stage==='focus' && !panelReady && t>=ringAt+.6){
      panelReady=true;
      refresh();
    }
    if(state.timer==='running'){
      state.tick(Date.now());
      if(state.timer==='done'){
        refresh();chime([523,659,784,1047,784,1047]);
        burst(211,407,48);
      }
    }
    const time=state.stage==='focus'?timeCode(state.remaining):'';
    if(time!==clock.textContent) clock.textContent=time;
    animateProgress(dt);
    // During a long focus session only the idle animation needs redrawing.
    // Input, the countdown and the first frames of a transition stay responsive.
    const idleFocus=state.stage==='focus' && panelReady && !auto && !pressed && !hover &&
      !effects.length && state.timer!=='ready';
    if(!idleFocus || now-lastPaint>=50 || clock.textContent!==paintedTime){
      render();lastPaint=now;paintedTime=clock.textContent;
    }
    requestAnimationFrame(frame);
  }
  let lastPaint=-100, paintedTime='';
  // Keep one 900 × 1600 backing store across viewport and DPR changes.
  canvas.width=W*2;canvas.height=H*2;
  prepare(ctx,2);
  window.addEventListener('resize',backdrop);
  backdrop();refresh();
  layers.scene=layer(()=>{wall();wood();monitor();keyboard();});
  rebuildDirt();
  requestAnimationFrame(frame);
}

// The desk cat is drawn in local 160 × 190 coordinates, with time in seconds.
function drawJugong(ctx, t, mood, moodAge = 1) {
  const ink = INK, fur = '#ff9838', white = '#fffaed', stripe = '#e56620';
  const worried = mood === 'mess', happy = mood === 'clean', sorting = mood === 'sort';
  const focused = mood === 'focus', scrubbing = mood === 'scrub';
  const breath = Math.sin((focused ? 2 : 3.2) * t);
  const nod = Math.sin(Math.PI * Math.min(1, moodAge / .32));
  const outlines = drawJugong.paths || (drawJugong.paths = new Map());
  function paint(p, fill, width, line) {
    if (fill) {
      ctx.fillStyle = fill;
      ctx.fill(p);
    }
    if (width) {
      ctx.strokeStyle = line;
      ctx.lineWidth = width;
      ctx.stroke(p);
    }
    return p;
  }
  function path(d, fill, width = 0, line = ink) {
    if (!outlines.has(d)) outlines.set(d, new Path2D(d));
    return paint(outlines.get(d), fill, width, line);
  }
  function oval(x, y, rx, ry, fill, width = 0, line = ink) {
    const p = new Path2D();
    p.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
    return paint(p, fill, width, line);
  }
  ctx.save();
  ctx.lineJoin = ctx.lineCap = 'round';

  // Tail, curled up behind the right haunch.
  ctx.save();
  ctx.translate(115, 176);
  ctx.rotate((happy || sorting ? .105 : .052) * Math.sin(t * (focused ? 2 : 4)));
  ctx.translate(-115, -176);
  const tail = path('M106 163 C132 168 139 151 132 138 C122 122 146 114 152 132 C163 165 141 188 104 181 Z', fur, 3.2);
  ctx.save();
  ctx.clip(tail);
  path('M120 144 Q138 149 160 134 L157 115 L117 113Z', white);
  path('M128 150 Q146 157 158 147 L158 156 Q145 164 127 156 Z M126 165 Q130 171 128 185 L119 185 L119 164Z', stripe);
  path('M104 177 Q151 182 154 143 L160 185 L104 185Z', '#bd5724');
  ctx.restore();
  paint(tail, null, 3.2, ink);
  ctx.restore();

  // Rounded haunches and shirt front.
  ctx.save();
  const body = path('M43 101 Q25 124 29 144 C13 163 21 182 41 182 H112 C137 181 136 153 121 142 Q116 116 103 102Z', fur, 3.3);
  ctx.clip(body);
  path('M102 111 L126 129 Q114 137 105 132 Q114 148 109 163 Q126 166 135 154 L136 185 L22 186 L16 166 L31 168 Q25 155 37 132 L25 129 L36 111Z', '#ee7529');
  path('M70 110 C50 107 48 162 41 182 L101 182 Q93 112 70 110Z', white);
  path('M17 152 Q44 156 32 160 Q26 161 15 159 Z M136 156 Q108 160 123 164 Q134 164 137 162Z', '#da6025');
  path('M33 104 L113 105 L117 126 Q80 141 26 125Z', 'rgba(132,57,26,.19)');
  ctx.restore();
  paint(body, null, 3.3, ink);
  path('M72 124 L83 156 L73 165 L62 156Z', '#28b8a5', 2.65);
  path('M67 147 L76 138 L78 144 L64 157Z M70 161 L81 150 L81 154 L73 163Z', '#a0f4cf');
  path('M44 112 L100 111 L94 125 L83 136 L72 125 L58 136 L46 126Z', white, 2.8);
  path('M62 121 L82 121 L77 132 L68 132Z', '#289f99', 2.6);

  function mitten(x, y) {
    ctx.save();
    ctx.translate(x, y);
    path('M-11 -10 Q0 -15 11 -10 C19 -4 18 12 5 12 C-15 14 -25 1 -11 -10Z', white, 3);
    path('M-15 2 Q-4 10 14 4 Q11 12 0 10 Q-12 9 -15 2Z', '#f7d9b4');
    path('M-10 8 Q-11 4 -8 2 M-2 11 Q-4 6 -1 4', null, 2, '#a17152');
    ctx.restore();
  }
  path('M57 166 L57 144 L45 133 L36 166Z', fur);
  path('M35 139 Q31 149 33 164 M56 165 L57 146', null, 3);
  mitten(43, 174);

  // Swinging clip-on ID with a portrait and a mint name strip.
  ctx.save();
  ctx.translate(47, 134);
  ctx.rotate(.13 + breath * .04 + nod * .12);
  path('M-10 5 H10 Q13 5 13 8 V22 Q13 25 10 25 H-10 Q-13 25 -13 22 V8 Q-13 5 -10 5Z', '#bd562d63');
  path('M-10 2 H10 Q13 2 13 5 V19 Q13 22 10 22 H-10 Q-13 22 -13 19 V5 Q-13 2 -10 2Z', white, 2.1);
  path('M-11.7 16 H11.7 V19 Q11.7 20.8 10 20.8 H-10 Q-11.7 20.8 -11.7 19Z', '#39bba9');
  path('M-3 -1 H3 V4 H-3Z', '#ffcd52', 1.8);
  path('M-9 7 L-6 9 H-4 L-1 7 V12 Q-1 15 -5 15 Q-9 15 -9 12Z', ORANGE);
  path('M2 9 H9 M2 13 H7', null, 1.7, '#956043');
  ctx.restore();

  // The raised leg pivots at the shoulder. Its paw is drawn in front of the cheek.
  const up = happy ? Math.min(1, moodAge / .36) : 0;
  const lift = (1 - Math.cos(up * Math.PI)) / 2 + .085 * Math.sin(up * Math.PI) ** 3;
  const angle = -lift * (2.13 + Math.sin(t * 6.8) * .105);
  ctx.save();
  ctx.translate(100, 139 + (scrubbing ? -2 + 2 * Math.cos(t * 13) : 0));
  ctx.rotate(angle);
  path('M-12 7 Q-9 -5 8 2 Q15 12 12 30 H-10Z', fur);
  path('M-12 7 L-10 26 M12 26 Q14 13 8 2', null, 3);
  if (lift < .5) {
    ctx.translate(2, 36);
    ctx.scale(1 - .68 * lift, 1);
    mitten(0, 0);
  }
  ctx.restore();

  // Ears and face move together.
  ctx.save();
  ctx.translate(76, 119 + breath * 1.35 + (scrubbing ? 2 + Math.sin(t * 12) : -nod * 2));
  ctx.rotate((worried ? -.055 : happy ? .067 : focused ? -.042 : -.01) + breath * .012);
  ctx.translate(-76, -119);
  const coat = ctx.createLinearGradient(70, 13, 70, 95);
  coat.addColorStop(0, '#ffb851');
  coat.addColorStop(.53, fur);
  coat.addColorStop(1, ORANGE);
  const head = path('M15 51 C14 37 14 13 20 9 C25 4 38 12 50 23 Q74 16 99 22 C114 10 125 4 130 9 C136 15 138 36 136 51 C146 65 148 82 141 95 C132 113 105 121 72 121 C40 121 17 112 10 94 C4 79 6 65 15 51Z', coat);
  ctx.save();
  ctx.clip(head);
  path('M6 62 C8 102 49 113 94 106 C119 101 140 91 132 43 L147 43 L154 106 L124 130 L1 125Z', '#f17c29');
  path('M38 17 C44 20 51 22 56 26 C26 31 20 53 12 68 L1 49 L0 5 L23 2Z', '#ffbe64');
  path('M49 24 Q76 17 100 23 Q115 10 127 7 L111 27 Q80 22 50 29Z', '#ffcc70');
  path('M37 37 l-5 5 M43 33 l-1 0', null, 3.4, '#ffe8ad');
  // Tabby markings.
  path('M42 17 C42 34 56 48 54 34 L52 14 Z M60 14 C60 54 76 51 72 14Z M85 14 C85 25 79 48 89 38 Q96 30 97 14 Z M4 55 C36 60 32 68 4 66 Z M4 71 C27 71 29 79 4 81Z M148 54 C116 59 114 68 149 65 Z M151 70 C122 70 119 79 149 81 Z', stripe);
  // The white blaze spreads out into two cheeks.
  path('M4 87 C23 75 46 83 54 73 C59 67 60 56 67 56 C74 56 75 69 80 74 C91 84 121 71 146 88 L141 125 L5 125Z', white);
  path('M6 82 Q25 118 83 114 C109 112 139 104 143 82 L145 112 L98 133 L14 123Z', '#f5d6b2');
  ctx.restore();
  paint(head, null, 3.5, ink);
  path('M24 42 Q20 29 24 18 Q35 21 41 30 Q31 34 24 42Z M111 29 Q118 20 126 18 Q131 30 127 43 Q121 34 111 29Z', '#ffa58b', 2.4, '#91472a');
  path('M24 28 Q24 21 25 20 Q32 22 38 29 Q28 24 24 28Z M114 29 L125 20 L127 29 Q123 24 114 29Z', '#f17f6d');
  path('M27 30 Q28 25 31 25 M119 29 L124 25', null, 2.4, '#ffded0');
  path('M16 86 L4 82 M17 94 L6 98 M133 86 L149 82 M133 94 L146 98', null, 2.65);
  for (const x of [29, 109]) {
    oval(x, 86, 12, 6.6, happy ? '#ff9b8b' : '#ffaf99');
    path('M' + (x - 5) + ' 88 l2 -4 m5 4 l2 -4', null, 2, '#f78276');
  }
  const blink = Math.min(1, Math.abs((t + .6) % 3.4 - 1.7) * 10);
  for (const x of [42, 92]) {
    ctx.save();
    ctx.translate(x, 70);
    if (worried || scrubbing || focused) {
      ctx.save();
      if (x > 60) ctx.scale(-1, 1);
      path(worried ? 'M-10 -16 Q-2 -15 3 -23' : scrubbing ? 'M-10 -19 Q-3 -19 6 -12' : 'M-10 -16 Q-5 -19 2 -16', null, 3.5);
      ctx.restore();
    }
    if (happy || blink < 0.25) {
      path(happy ? 'M-10 3 Q-2 -12 9 1' : 'M-8 1 Q0 6 8 1', null, 4);
    } else {
      ctx.translate(focused ? -4 : scrubbing ? Math.sin(t * 8) * 1.8 - 2 : -1, scrubbing || focused ? 3 : 0);
      ctx.scale(1, blink * (scrubbing || focused ? .84 : 1));
      oval(0, 0, 9.1, 11.5, '#432922');
      path('M-6 3 Q0 8 6 3 C6 11 -6 11 -6 3Z', '#a95c37');
      if (sorting) {
        path('M-1 -9 Q0 -4 6 -3 Q0 -2 -1 5 Q-2 -2 -7 -3 Q-2 -4 -1 -9Z', '#fff6bc');
      } else {
        oval(-3, -4, 3.3, 3.6, '#fffefb');
      }
      oval(3, 4, 1.7, 1.7, '#fff9ee');
    }
    ctx.restore();
  }
  if (happy) {
    path('M57 90 C58 109 76 109 77 90 L67 88Z', '#a74035', 2.6);
    path('M60 97 Q67 92 74 97 C70 104 64 104 60 97Z', '#ff948a');
  } else if (worried) {
    oval(67, 95, 5.5, 5.2, '#ee8e78', 2.5);
  }
  path(scrubbing ? 'M58 91 Q63 93 67 89 Q71 93 76 91 M67 89 L67 84' : 'M56 88 Q59 95 67 88 Q74 95 78 88 M67 88 L67 84', null, 2.9);
  path('M63 82 C62 79 72 79 71 82 Q67 89 63 82Z', '#ed8768', 2.3);
  if (worried) {
    ctx.translate(127, 52 + Math.sin(t * 5) * 2);
    path('M0 -15 C-2 -11 -10 -3 -10 3 C-10 17 10 17 10 3 C10 -3 3 -11 0 -15Z', '#69c6ef', 2.8);
    path('M0 -12 C-2 -8 -8 -3 -8 3 C-8 11 4 8 7 0Z', '#aeefff');
    path('M-2 -5 Q-6 0 -5 3', null, 2.9, 'white');
    oval(3, 6, 1.35, 1.35, '#fff');
  }
  ctx.restore();

  if (lift >= .5) {
    ctx.translate(100, 139);
    ctx.rotate(angle);
    ctx.translate(2, 36);
    ctx.rotate(-angle + .24 + .13 * Math.sin(t * 6.8));
    ctx.scale(.32 + lift * .68, .1 + lift * .9);
    path('M-15 3 C-24 -6 -17 -16 -10 -13 C-10 -23 2 -24 4 -16 C10 -22 18 -15 15 -8 C25 -7 22 5 16 7 C11 21 -10 22 -15 3Z', white, 3.1);
    path('M-12 5 Q0 17 15 6 C9 19 -8 18 -12 5Z', '#f4d6b4');
    path('M-9 6 C-10 1 -6 1 -4 -3 Q0 -9 5 -2 C7 1 11 2 9 6 C7 10 3 7 0 7 C-3 7 -7 11 -9 6Z', '#f28f81');
    for (const [x, y] of [[-13,-6],[-3,-13],[9,-10],[15,-1]]) {
      oval(x, y, 2.8, 3.7, '#fa9987');
    }
  }
  ctx.restore();
}
// Small desk objects in local coordinates, centered on the drag anchor.
function drawClutter(ctx, kind, muted) {
  const ink = muted?'#95694c':INK, paper = CREAM, red = muted?'#df8060':'#ee5946';
  const cache = drawClutter.paths || (drawClutter.paths = new Map());
  const path = d => {
    if (!cache.has(d)) cache.set(d, new Path2D(d));
    return cache.get(d);
  };
  function paint(p, fill, w, stroke = ink) {
    if (fill) { ctx.fillStyle = fill; ctx.fill(p); }
    if (w) { ctx.lineWidth = w; ctx.strokeStyle = stroke; ctx.stroke(p); }
  }
  const shape = (d, fill, w, stroke) => paint(path(d), fill, w, stroke);
  const line = (d, stroke, w) => paint(path(d), null, w, stroke);
  function dot(x, y, rx, ry, fill, w, stroke) {
    const p = new Path2D();
    p.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
    paint(p, fill, w, stroke);
  }
  ctx.save();
  ctx.lineJoin = ctx.lineCap = 'round';
  if (kind === 'box') {
    // Open flaps and interior.
    shape('M-43 7 L-27 -23 L-39 -37 Q-42 -42 -36 -42 L26 -36 Q31 -35 34 -31 L49 -10 L39 16 Z', paper, 2.9);
    shape('M-27 -23 L48 -12 L26 19 L-43 7 Z', '#d29c6a', 2.3);
    shape('M-43 8 L-61 -3 Q-64 -5 -60 -9 L-45 -30 Q-42 -34 -39 -31 L-27 -23 Z', paper, 2.8);
    shape('M26 16 L49 -11 L60 -1 Q63 2 60 6 L44 24 Q42 27 38 25 Z', '#f9e2be', 2.7);
    line('M-48 -1 L-34 -21 M42 16 L53 3', '#e7c49f', 2.4);
    // A heap of noodles, egg, and chopsticks.
    shape('M-41 6 Q-41 -9 -30 -10 Q-30 -26 -10 -23 Q-3 -33 7 -24 Q23 -29 27 -18 Q43 -18 41 -4 L23 19 Z', '#f3a329', 2.5);
    shape('M-5 -1 L25 -59 Q27 -62 30 -60 Q32 -59 31 -56 L0 2 Z M7 2 L51 -49 Q54 -52 56 -49 Q58 -47 55 -44 L12 6 Z', '#ffcc7a', 2.7);
    line('M24 -49 L27 -47 M47 -39 L49 -37', '#d9743f', 3.4);
    dot(-17, -14, 14, 14, paper, 2.4);
    dot(-16, -13, 7.4, 7.4, '#ffac22', 1.8, '#d27820');
    dot(-18.7, -16.3, 2.3, 1.6, '#fff09b');
    for (const strand of [
      'M-36 3 Q-36 -7 -25 -4 T-9 -3 Q-1 -1 2 -9 T15 -11 Q21 -7 27 -10 T37 -7',
      'M-32 7 Q-25 -2 -18 6 T0 4 Q8 -5 15 -1 T30 -2',
      'M-2 9 Q4 2 13 8 T30 5'
    ]) {
      line(strand, '#b65816', 7.7);
      line(strand, '#ffda54', 4.6);
    }
    shape('M-33 -8 L-39 -11 L-36 -17 L-29 -14 Z M-14 3 L-9 -2 L-4 3 L-10 8 Z M16 -7 L23 -10 L25 -4 L18 -1 Z', '#8ac763', 1.9);
    shape('M0 -14 L6 -19 L10 -13 L5 -9 Z M9 4 L14 3 L16 8 L11 9 Z', '#ff7040', 1.6);
    // Folded carton and printed cat seal.
    shape('M-44 5 L27 14 L48 -9 L38 40 Q37 44 34 46 L20 57 Q18 59 15 58 L-32 52 Q-36 51 -36 47 Z', '#ebc292', 3);
    shape('M-44 5 L27 14 L20 57 Q18 59 15 58 L-32 52 Q-36 51 -36 47 Z', paper, 2.7);
    shape('M-42 8 L25 16 L24 22 L-40 14 Z M-35 43 Q-12 51 20 51 L18 57 L-32 51 Z', '#f8e0bc');
    line('M40 9 L32 26 L30 40', '#c38f62', 2);
    shape('M-41 21 L24 29 L42 12 L41 20 L23 36 L-39 28 Z M-38 32 L23 40 L40 25 L39.5 28 L22.5 43 L-38 35 Z', red);
    line('M-42 16 L-38 39 M26 19 L22 47 M45 5 L39 33', ink, 2.7);
    dot(-8, 33, 16, 16, red, 2.3, paper);
    shape('M-19 35 Q-20 32 -17 30 L-16 23 L-10 27 L-5 27 L1 24 L1 31 Q5 41 -8 41 Q-18 41 -19 35', paper);
    dot(-12, 33, 1.35, 1.9, red);
    dot(-4, 34, 1.35, 1.9, red);
    line('M-10 36 Q-8 39 -6 36.5', red, 1.6);
    shape('M-33 -1 C-18 -3 -21 14 -27 18 Q-31 20 -32 16 Q-27 10 -28 6 Q-28 3 -33 4', '#ffd451', 2, '#ae571d');
  } else if (kind === 'tea') {
    // The transparent tapered cup and its last layer of pearls.
    shape('M-34 -21 L-27 49 C-26 64 26 64 27 49 L34 -21 Z', '#e9ad69', 3);
    shape('M-31 -10 L-25 48 C-22 59 21 60 25 48 L31 -10 Z', '#ffd78b');
    shape('M16 -13 L12 49 Q9 55 -11 57 Q19 60 25 50 L32 -15 Z', '#db8e53');
    shape('M-31 -15 Q-30 -2 -16 -4 T6 -5 Q23 0 31 -10 L32 -19 Z', '#ffe9ba');
    line('M-25 46 C-21 57 22 57 25 46', '#be7647', 2.4);
    for (const [x,y,r] of [[-20,39,4],[-10,39,4.4],[1,41,4.6],[10,36,4.7],[20,39,4.1],[-15,46,4.2],[-5,48,4.2],[6,48,4.7],[16,45,4]]) {
      dot(x, y, r, r, '#56313a');
      dot(x-1, y-1.6, 1.5, 1.1, '#a76959');
    }
    dot(-2, 15, 16, 16, red, 2.4, paper);
    shape('M-9 20 Q-11 17 -6 14 Q-2 8 2 14 Q8 19 4 22 Q2 23 -2 22 Q-8 24 -9 20', paper);
    for (const [x,y] of [[-11,13],[-6,8],[1,8],[6,12]]) dot(x,y,2.3,3,paper);
    line('M-26 -5 L-24 13 M-23 20 L-22.6 24', '#fff9dabd', 4);
    line('M21 4 L25 3 M20 13 L23 12 M18 22 L23 21 M18 31 L21 30', '#be743b', 1.6);
    // Raised lid, striped straw.
    shape('M-38 -28 L-34 -35 C-25 -48 25 -48 34 -35 L38 -28 L38 -22 C37 -8 -37 -8 -38 -22 Z', '#b7dfd7', 2.8);
    dot(0,-28,37.8,11, paper, 2.4);
    dot(0,-31,34.6,11.8, '#fffcee', 2.5);
    line('M-23 -28 Q-6 -20 24 -28', '#b7dfd7', 3.2);
    dot(5,-32,9,3.5, ink);
    shape('M-1 -33 L8 -59 Q12 -63 19 -56 L11 -31 Q7 -29 -1 -33 Z', red, 2.7);
    shape('M7 -52 L15 -46 L13 -41 L5 -47 Z M3 -41 L11 -35 L10 -32 L7 -32 L2 -36 Z', paper);
    line('M10 -58 L17 -56', '#9c3933', 2.1);
  } else if (kind === 'wire') {
    // Cable runs are stroked separately so they cross over one another.
    const cable = muted?'#98949a':'#546584', shadow = muted?'#725554':'#3f3033';
    for (const d of [
      'M-33 -16 C-15 3 9 -47 34 -32 C62 -14 42 14 16 24 C-26 41 -42 -7 -22 -27 C-10 -39 13 -33 29 -16',
      'M29 -16 C47 4 31 21 -3 32 C-50 48 -51 2 -29 -8 C-11 -17 11 3 26 5',
      'M26 5 C60 13 68 -24 42 -25 C16 -27 15 37 -20 34 C-51 32 -61 -10 -35 -8 C-17 -7 -12 15 4 15',
      'M4 15 C34 15 26 -35 3 -36 C-22 -37 -42 18 -14 19 C10 20 16 -15 0 -15 C-16 -15 -6 42 32 23'
    ]) {
      line(d, shadow, 10);
      line(d, cable, 5.6);
    }
    line('M35 -31 Q41 -28 43 -23 M-26 5 Q-26 17 -17 19 M-45 -5 Q-54 -2 -49 11 M-16 -23 Q-5 -39 7 -35 M9 19 Q15 25 23 24 M-3 -11 Q-8 -2 0 10 M39 5 Q54 4 57 -8', '#9cacc1', 1.9);
    // USB-A and USB-C ends.
    for (const big of [true, false]) {
      ctx.save();
      ctx.translate(big ? -28 : 26, big ? -14 : 25);
      ctx.rotate(big ? Math.PI + 0.54 : 0.22);
      shape('M0 -5 L10 -5 L10 5 L0 5 Q-3 5 -3 2 L-3 -2 Q-3 -5 0 -5', '#93aabc', 2.4);
      line('M2 -3 L2 3', shadow, 1.7);
      if (big) {
        shape('M22 -8 H38 Q40 -8 40 -6 V6 Q40 8 38 8 H22 Z', '#b4c7d8', 2.4);
        line('M29 -6 L38 -6', '#edf9f9', 2.2);
        line('M33 -4 V-2 M33 2 V4', shadow, 3);
      } else {
        shape('M22 -5 H38 Q40 -5 40 -2 V2 Q40 5 38 5 H22 Z', '#b4c7d8', 2.4);
        line('M29 -2 H37', '#edf9f9', 1.8);
      }
      ctx.scale(1,big ? 1 : .8);
      shape('M6 -7 Q6 -11 10 -11 H23 Q27 -11 27 -7 V7 Q27 11 23 11 H10 Q6 11 6 7 Z', paper, 2.7);
      shape('M8 3 Q10 7 25 5 V8 Q25 10 21 10 H10 Q8 10 8 7 Z', '#e2b989');
      line('M12 -5 V2 M16 -5 V2', '#b78c73', 2);
      ctx.restore();
    }
  }
  ctx.restore();
}
