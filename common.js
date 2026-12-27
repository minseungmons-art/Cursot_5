const supabaseUrl = 'https://korowqpkgcvldqmhwznw.supabase.co';
const supabaseKey = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imtvcm93cXBrZ2N2bGRxbWh3em53Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzU0NzYxNDAsImV4cCI6MjA5MTA1MjE0MH0.mzKmZpR6yhZH1e2JU0Q9ImRxeOAjXT6eF5dnXDLNIro';
const supabaseClient = supabase.createClient(supabaseUrl, supabaseKey);
const $ = id => document.getElementById(id);
const room = new URLSearchParams(location.search).get('room') || '';
const modern = id => id.startsWith('px-');
const weekdays = [...'월화수목금토일'];
const urlFor = (page, id = room) => page + '.html?' + new URLSearchParams({room:id});
const session = id => JSON.parse(sessionStorage.getItem('room_' + id) || '{}');
const memberKey = (id,name) => 'pxo-ticket:' + id + ':' + name;
const pad = n => String(n).padStart(2,'0');
const datePart = d => d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate());
const clock = minutes => pad(Math.floor(minutes/60))+':'+pad(minutes%60);
const closed = r => r.final != null || (!!r.deadline && Date.parse(r.deadline)<=Date.now());
const rosterNames = value => [...new Set(value.split(/[,，\n]/).map(s=>s.trim()).filter(Boolean))];
const dateTime = iso => new Date(iso).toLocaleString('ko-KR',{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'});
function el(tag, text, cls){
    const node=document.createElement(tag);
    if(text!=null) node.textContent=text;
    if(cls) node.className=cls;
    return node;
}
function action(text,fn,cls='btn-secondary'){
    const b=el('button',text,cls);
    b.type='button';
    b.onclick=fn;
    return b;
}
function errorText(e){
    return e.code==='PGRST202' ? '새 방 기능을 사용하려면 Supabase 설정이 필요합니다.' : e.message || '연결을 확인하고 다시 시도해 주세요.';
}
async function copyText(text){
    try { await navigator.clipboard.writeText(text); alert('복사했습니다.'); }
    catch { prompt('아래 내용을 복사하세요.',text); }
}
function applyTheme(){
    const light=localStorage.getItem('pxo-theme')==='light';
    document.documentElement.dataset.theme=light?'light':'dark';
    $('theme').textContent=light?'☾ 다크 모드':'☀ 라이트 모드';
}
document.addEventListener('DOMContentLoaded',()=>{
    applyTheme();
    $('theme').onclick=()=>{
        localStorage.setItem('pxo-theme',document.documentElement.dataset.theme==='light'?'dark':'light');
        applyTheme();
    };
});
async function rpc(op,id,payload={}){
    const {data,error}=await supabaseClient.rpc('pxo_room',{op,room_code_in:id,payload});
    if(error) throw error;
    return data;
}
async function access(op,id,password,name,settings={}){
    const enc=new TextEncoder();
    const key=await crypto.subtle.importKey('raw',enc.encode(password),'PBKDF2',false,['deriveBits']);
    const bytes=await crypto.subtle.deriveBits({name:'PBKDF2',salt:enc.encode('pxo/'+id),iterations:600000,hash:'SHA-256'},key,256);
    const proof=Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
    const info=await rpc(op,id,{...settings,name,proof,ticket:localStorage.getItem(memberKey(id,name))});
    localStorage.setItem(memberKey(id,name),info.ticket);
    if(info.host) localStorage.setItem('pxo-host:'+id,info.host);
    return info.title;
}
async function roomAction(op,extra={}){
    const name=session(room).userName;
    const ticket=localStorage.getItem(memberKey(room,name));
    const host=localStorage.getItem('pxo-host:'+room);
    const result=await rpc(op,room,{...extra,name,ticket,host});
    if(result.title) rememberTitle(room,result.title);
    return result;
}
function rememberTitle(id,title){
    const entries=JSON.parse(localStorage.getItem('pxo_global_history')||'[]');
    const entry=entries.find(h=>h.id===id);
    if(entry && entry.title!==title){
        entry.title=title;
        localStorage.setItem('pxo_global_history',JSON.stringify(entries));
    }
}
function dayDate(start,day){
    const d=new Date(start+'T12:00:00Z');
    d.setUTCDate(d.getUTCDate()+day);
    return d.toISOString().slice(0,10);
}
function dayLabel(r,day){
    if(!r.start) return weekdays[day]+'요일';
    const iso=dayDate(r.start,day);
    const d=new Date(iso+'T12:00:00Z');
    return (d.getUTCMonth()+1)+'/'+d.getUTCDate()+' ('+weekdays[(d.getUTCDay()+6)%7]+')';
}
// IDs count minutes from 09:00, with 840 minutes per day.
// The storage offset distinguishes these IDs from old 30-minute answers.
const DAY=840, OFFSET=10000;
function durationText(n){
    return [n>=60?Math.floor(n/60)+'시간':'',n%60?n%60+'분':''].filter(Boolean).join(' ')||'0분';
}
function meetingStarts(duration){
    const starts=[];
    for(let d=0;d<7;d++)
        for(let t=0;t+duration<=DAY;t+=duration)starts.push(d*DAY+t);
    return starts;
}
function decodeRoom(r){
    if(r.final!=null)r.final=r.final>=OFFSET?r.final-OFFSET:r.final*30;
    const starts=meetingStarts(r.duration);
    if(r.final!=null&&!starts.includes(r.final))starts.push(r.final);
    for(const m of r.members){
        if(!m.slots.length)continue;
        if(m.slots[0]>=OFFSET){m.slots=m.slots.map(i=>i-OFFSET);continue;}
        const old=new Set(m.slots);
        m.legacy=true;
        m.slots=starts.filter(i=>{
            for(let j=Math.floor(i/30);j*30<i+r.duration;j++)if(!old.has(j))return false;
            return true;
        });
    }
    return r;
}
function slotLabel(r,i){
    const t=540+i%DAY;
    return dayLabel(r,Math.floor(i/DAY))+' '+clock(t)+'–'+clock(t+r.duration);
}
function description(r){
    return [r.start?r.start+' ~ '+dayDate(r.start,6)+' · 한국 시간':'요일 기준',r.duration+'분 회의',
        r.final!=null?'일정 확정':r.deadline?dateTime(r.deadline)+(closed(r)?' 마감됨':' 마감'):'마감 없음'].join(' · ');
}
async function loadRoom(){
    if(modern(room)) return decodeRoom(await roomAction('read'));
    const groups=new Map();
    for(let offset=0;;offset+=500){
        const {data,error}=await supabaseClient.from('schedules').select('day,time,user_name')
            .eq('room_id',room).order('day').order('time').order('user_name').range(offset,offset+499);
        if(error) throw error;
        for(const row of data){
            const day=weekdays.indexOf(row.day), hour=Number(row.time.split(':')[0]);
            if(day<0||hour<9||hour>22)continue;
            if(!groups.has(row.user_name))groups.set(row.user_name,new Set());
            const i=day*DAY+(hour-9)*60;
            groups.get(row.user_name).add(i);
        }
        if(data.length<500)break;
    }
    return {title:'Plan X Output',duration:60,roster:[],members:[...groups].map(([name,s])=>({name,slots:[...s]}))};
}
function analyse(r){
    const submitted=r.members.filter(m=>m.slots.length||m.legacy).map(m=>({name:m.name,set:new Set(m.slots)}));
    const names=[...new Set([...r.roster,...r.members.map(m=>m.name)])];
    const missing=names.filter(name=>!submitted.some(m=>m.name===name));
    const slots=[];
    const starts=meetingStarts(r.duration);
    if(r.final!=null&&!starts.includes(r.final))starts.push(r.final);
    for(const i of starts){
        const yes=[],no=[];
        for(const m of submitted)(m.set.has(i)?yes:no).push(m.name);
        slots.push({i,yes,no});
    }
    const ranked=slots.filter(s=>s.yes.length).sort((a,b)=>b.yes.length-a.yes.length||a.i-b.i);
    return {submitted,names,missing,slots,ranked};
}
