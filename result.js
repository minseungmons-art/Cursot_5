document.addEventListener('DOMContentLoaded',()=>{
    if(!room||modern(room)&&!session(room).userName){
        location.replace(room?urlFor('index'):'index.html');return;
    }
    const more=document.body.dataset.results==='more';
    const list=names=>names.length?names.join(', '):'없음';
    $('back-btn').href=session(room).userName?urlFor('schedule'):urlFor('index');
    $('results-link').href=urlFor(more?'result':'more-times');
    let r, stats, previous, version=0, focusedSlot=0;
    function detail(s){
        focusedSlot=s.i;
        $('detail').replaceChildren(el('strong',slotLabel(r,s.i)),
            el('p','가능 '+s.yes.length+'명 · '+list(s.yes)),
            el('p','불가능 '+s.no.length+'명 · '+list(s.no),'hint'));
    }
    function heatmap(){
        const board=$('board'), member=$('filter').value;
        board.replaceChildren(el('span','시작','axis'));
        for(let d=0;d<7;d++)board.append(el('span',dayLabel(r,d),'axis'));
        const bySlot=new Map(stats.slots.map(s=>[s.i,s]));
        const total=stats.submitted.length;
        $('heat-hint').textContent=member?member+'님의 가능한 시작 시간을 표시합니다.':
            '숫자는 참석 가능 인원입니다. 색이 진할수록 더 많이 참석할 수 있습니다. 칸을 누르거나 가리켜 명단을 확인하세요.';
        for(let row=0;row+r.duration<=DAY;row+=r.duration){
            board.append(el('span',clock(540+row),'tick'));
            for(let day=0;day<7;day++){
                const s=bySlot.get(day*DAY+row);
                const count=member?Number(s.yes.includes(member)):s.yes.length;
                const b=action(member?(count?'✓':'–'):String(count),()=>detail(s),'heat-cell');
                b.onpointerenter=b.onfocus=()=>detail(s);
                b.setAttribute('aria-label',slotLabel(r,s.i)+' 가능 '+list(s.yes)+' / 불가능 '+list(s.no));
                if(count){
                    b.style.backgroundColor='rgba(95,69,213,'+(.21+.79*count/(member?1:total))+')';
                    if(member||count/total>.45)b.style.color='#fff';
                }
                if(r.final===s.i)b.classList.add('chosen');
                board.append(b);
            }
        }
        detail(bySlot.get(focusedSlot)||stats.slots[0]);
    }
    function calendarLink(){
        const iso=dayDate(r.start,Math.floor(r.final/DAY));
        const start=540+r.final%DAY;
        const stamp=min=>iso.replaceAll('-','')+'T'+clock(min).replace(':','')+'00';
        const a=el('a','Google 캘린더에 추가','btn-primary results-link');
        a.href='https://calendar.google.com/calendar/render?'+new URLSearchParams({
            action:'TEMPLATE',text:r.title,dates:stamp(start)+'/'+stamp(start+r.duration),ctz:'Asia/Seoul'
        });
        a.target='_blank';a.rel='noopener noreferrer';
        return a;
    }
    function render(){
        $('title').textContent=r.title;
        $('meta').textContent=description(r);
        $('content').hidden=false;
        $('submission-status').textContent='현재 '+stats.submitted.length+'명 제출 완료 / 전체 '+stats.names.length+'명';
        $('missing').textContent='제출 · '+list(stats.submitted.map(m=>m.name))+
            (r.start?'　미제출 · '+list(stats.missing):'　기존 방은 제출자만 집계합니다.');
        $('results-link').textContent=more?'← 상위 3개 보기':'나머지 시간대 보기 ('+Math.max(0,stats.ranked.length-3)+') →';
        $('heading').textContent=more?'4위 이후 시간대':'추천 시간';
        const final=$('final');
        final.hidden=r.final==null;
        final.replaceChildren();
        if(r.final!=null){
            final.append(el('strong','확정 일정　'+dayDate(r.start,Math.floor(r.final/DAY)).slice(0,4)+'년 '+slotLabel(r,r.final)),calendarLink());
            if(r.owner)final.append(action('확정 취소',()=>{
                if(confirm('확정을 취소할까요? 기존 제출 마감은 유지됩니다.'))manage('reopen');
            }));
        }
        const cards=$('result-container');
        cards.replaceChildren();
        const visible=more?stats.ranked.slice(3):stats.ranked.slice(0,3);
        if(!visible.length) cards.textContent=!stats.submitted.length?'아직 등록된 일정이 없습니다.':
            !stats.ranked.length?'회의 길이만큼 연속으로 가능한 시간이 없습니다.':'4위 이후 시간대가 없습니다.';
        visible.forEach((s,index)=>{
            const card=el('article',null,'result-card');
            const header=el('div',null,'slot-heading');
            const info=el('div',null,'result-info');
            info.append(el('h3',slotLabel(r,s.i)),el('p',s.yes.length+'명 참석 가능'));
            if(s.no.length)info.append(el('p','불가능 · '+list(s.no)));
            header.append(el('div',(index+(more?4:1))+'위','result-rank'),info);
            const badges=el('div',null,'result-users');
            for(const name of s.yes)badges.append(el('span',name,'user-badge'));
            card.append(header,badges);
            if(r.owner&&r.final==null){
                card.append(action('일정 확정',()=>{
                    if(!r.meetingGrid)return alert('일정 확정을 위해 Supabase 설정을 업데이트해 주세요.');
                    if(confirm(slotLabel(r,s.i)+'으로 확정하고 제출을 마감할까요?'))manage('finalize',{slot:OFFSET+s.i});
                }));
            }
            cards.append(card);
        });
        $('admin').hidden=!r.owner;
        if(r.owner&&!$('admin').open)fillSettings();
        if(!more){
            $('heat').hidden=false;
            const filter=$('filter'),old=filter.value;
            filter.replaceChildren(new Option('전체 팀원',''));
            for(const m of stats.submitted)filter.add(new Option(m.name,m.name));
            if(stats.submitted.some(m=>m.name===old))filter.value=old;
            filter.onchange=heatmap;
            heatmap();
        }
    }
    function fillSettings(){
        $('rename').value=r.title;
        $('people').value=r.roster.join(', ');
        const d=r.deadline?new Date(r.deadline):null;
        $('cutoff').min=r.start ? r.start+'T00:00' : '';
        $('cutoff').value=d?datePart(d)+'T'+pad(d.getHours())+':'+pad(d.getMinutes()):'';
    }
    $('settings').onsubmit=e=>{
        e.preventDefault();
        manage('settings',{title:$('rename').value.trim(),roster:rosterNames($('people').value),
            deadline:$('cutoff').value?new Date($('cutoff').value):null});
    };
    $('delete').onclick=()=>{
        if(confirm('이 방과 모든 팀원의 제출 기록을 삭제할까요? 삭제 후에는 복구할 수 없습니다.'))manage('delete');
    };
    async function manage(op,extra){
        try{
            await roomAction(op,extra);
            if(op==='delete'){
                const key='pxo_global_history';
                localStorage.setItem(key,JSON.stringify(JSON.parse(localStorage.getItem(key)||'[]').filter(h=>h.id!==room)));
                localStorage.removeItem('pxo-host:'+room);
                sessionStorage.removeItem('room_'+room);
                location.replace('index.html');return;
            }
            $('admin').open=false;
            previous=null;
            await refresh();
        }catch(e){alert(errorText(e));}
    }
    $('copy-result').onclick=()=>{
        const choices=r.final==null?stats.ranked.slice(more?3:0,more?undefined:3):stats.slots.filter(s=>s.i===r.final);
        const lines=choices.map((s,i)=>(r.final==null?(i+(more?4:1))+'위':'확정')+' '+slotLabel(r,s.i)+' · '+s.yes.length+'명 ('+list(s.yes)+')');
        copyText([r.title,description(r),...lines,new URL(urlFor('result'),location.href).href].join('\n'));
    };
    async function refresh(){
        const request=++version;
        try{
            const data=await loadRoom();
            if(request!==version)return;
            const key=JSON.stringify(data)+closed(data);
            if(previous===key)return;
            r=data;stats=analyse(r);
            if(previous==null)focusedSlot=r.final??stats.ranked[0]?.i??0;
            render();previous=key;
        }catch(e){
            if(request!==version)return;
            previous=null;
            $('meta').textContent=errorText(e);
            for(const id of ['content','final','admin','heat'])$(id).hidden=true;
        }
    }
    refresh();
    if(modern(room))setInterval(()=>{if(!document.hidden)refresh();},10000);
    else{
        let timer;
        supabaseClient.channel('result_room:'+room)
            .on('postgres_changes',{event:'*',schema:'public',table:'schedules',filter:'room_id=eq.'+room},
                ()=>{clearTimeout(timer);timer=setTimeout(refresh,150);}).subscribe();
    }
    document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh();});
});
