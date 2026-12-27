document.addEventListener('DOMContentLoaded', async()=>{
    const name=session(room).userName;
    if(!room||!name){ location.replace(room?urlFor('index'):'index.html');return; }
    $('room-code').textContent=room;
    $('copy-link-btn').onclick=()=>copyText(room);
    $('share').onclick=()=>copyText(new URL(urlFor('index'),location.href).href);
    $('results').href=urlFor('result');
    let r;
    try {r=await loadRoom();}
    catch(e){$('welcome-text').textContent=errorText(e);return;}
    $('editor').hidden=false;
    $('title').textContent=r.title;
    $('welcome-text').textContent=name+'님의 가능한 시간을 선택해 주세요.';
    const step=r.start?1:2;
    const board=$('board'), cells=new Map(), headers=[], history=[];
    let picked=new Set(r.members.find(m=>m.name===name)?.slots||[]);
    let busy=false,drag=null;
    const locked=()=>busy||!!closed(r);
    function refresh(){
        const disabled=locked();
        $('meta').textContent=description(r)+(r.final!=null?' · '+slotLabel(r,r.final):'');
        $('total').textContent='선택한 시간 '+(picked.size/2)+'시간';
        $('undo').disabled=disabled||!history.length;
        $('reset-btn').disabled=disabled||!picked.size;
        $('all').disabled=disabled;
        $('confirm-btn').disabled=disabled||!picked.size;
        $('confirm-btn').textContent=busy?'저장 중…':closed(r)?'제출 마감':'일정 제출하기';
        headers.forEach(b=>b.disabled=disabled);
        for(const [i,b] of cells){
            b.disabled=disabled;
            b.setAttribute('aria-pressed',picked.has(i));
        }
    }
    function remember(){
        history.push(new Set(picked));
        if(history.length>60)history.shift();
    }
    function change(i,on){
        for(let j=i;j<i+step;j++)on?picked.add(j):picked.delete(j);
    }
    function toggleGroup(indices){
        if(locked())return;
        remember();
        const on=indices.some(i=>!picked.has(i));
        indices.forEach(i=>change(i,on));
        refresh();
    }
    board.append(el('span','시간','axis'));
    for(let day=0;day<7;day++){
        const btn=action(dayLabel(r,day),()=>toggleGroup([...cells.keys()].filter(i=>Math.floor(i/28)===day)),'axis');
        headers.push(btn);board.append(btn);
    }
    for(let row=0;row<28;row+=step){
        board.append(el('span',clock(540+row*30),'tick'));
        for(let day=0;day<7;day++){
            const i=day*28+row;
            // Touch and keyboard use native clicks. Mouse capture directs its click to the board.
            const b=action('',()=>toggleGroup([i]),'time-cell');
            b.dataset.slot=i;
            b.setAttribute('aria-label',dayLabel(r,day)+' '+clock(540+row*30));
            cells.set(i,b);board.append(b);
        }
    }
    function paint(i){
        change(i,drag.on);
        cells.get(i).setAttribute('aria-pressed',drag.on);
        $('total').textContent='선택한 시간 '+picked.size/2+'시간';
    }
    board.onpointerdown=e=>{
        if(e.pointerType!=='mouse')return;
        const b=e.target.closest('.time-cell');
        if(!b||e.button!==0||drag||locked())return;
        const i=Number(b.dataset.slot);
        remember();drag={id:e.pointerId,on:!picked.has(i),last:i};
        board.setPointerCapture(e.pointerId);
        paint(i);
    };
    board.onpointermove=e=>{
        if(drag?.id!==e.pointerId||locked())return;
        const b=document.elementFromPoint(e.clientX,e.clientY)?.closest('.time-cell');
        if(!b)return;
        const i=Number(b.dataset.slot),last=drag.last;
        const stride=i%28===last%28?28:Math.floor(i/28)===Math.floor(last/28)?step:0;
        if(stride)for(let j=Math.min(i,last);j<Math.max(i,last);j+=stride)paint(j);
        paint(i);drag.last=i;
    };
    board.onlostpointercapture=board.onpointerup=board.onpointercancel=e=>{
        if(drag?.id===e.pointerId){drag=null;refresh();}
    };
    $('all').onclick=()=>toggleGroup([...cells.keys()]);
    $('reset-btn').onclick=()=>{remember();picked.clear();refresh();};
    $('undo').onclick=()=>{if(history.length)picked=history.pop();refresh();};
    document.addEventListener('keydown',e=>{
        if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='z'){e.preventDefault();$('undo').click();}
    });
    refresh();
    if(modern(room)){
        setInterval(async()=>{
            if(document.hidden||busy||drag)return;
            try{
                const update=await loadRoom();
                if(busy||drag)return;
                r=update;
                $('title').textContent=r.title;
                refresh();
            }catch(e){$('meta').textContent=errorText(e);}
        },15000);
    }
    $('confirm-btn').onclick=async()=>{
        if(locked()||!picked.size)return;
        busy=true;refresh();
        try{
            if(modern(room)) await roomAction('save',{slots:[...picked]});
            else {
                const rows=[...picked].filter(i=>i%2===0).map(i=>({
                    room_id:room,user_name:name,day:weekdays[Math.floor(i/28)],time:(9+i%28/2)+':00'
                }));
                const {error}=await supabaseClient.from('schedules').delete().eq('room_id',room).eq('user_name',name);
                if(error)throw error;
                const saved=await supabaseClient.from('schedules').insert(rows);
                if(saved.error)throw saved.error;
            }
            location.href=urlFor('result');
        }catch(e){alert(errorText(e));busy=false;refresh();}
    };
});
