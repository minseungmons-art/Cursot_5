const historyKey = 'pxo_global_history';
const historyLifetime = 15 * 24 * 60 * 60 * 1000;

// 이전 버전의 월/일 시:분 기록은 현재 시점보다 늦지 않은 가장 최근 연도로 해석한다.
function lastVisit(entry, now) {
    if (Number.isFinite(entry.visitedAt)) return entry.visitedAt;
    const parts = /^(\d{1,2})\/(\d{1,2}) (\d{1,2}):(\d{2})$/.exec(entry.date);
    if (!parts) return NaN;
    const [, month, day, hour, minute] = parts.map(Number);
    const date = new Date(new Date(now).getFullYear(), month - 1, day, hour, minute);
    if (date.getTime() > now) date.setFullYear(date.getFullYear() - 1);
    if (date.getMonth() !== month - 1 || date.getDate() !== day) return NaN;
    return date.getTime();
}

function recentRooms(now = Date.now()) {
    let entries;
    try {
        entries = JSON.parse(localStorage.getItem(historyKey));
    } catch {
        return [];
    }
    if (!Array.isArray(entries)) return [];
    return entries.filter(entry => entry && entry.id)
        .map(entry => ({ ...entry, visitedAt: lastVisit(entry, now) }))
        .filter(entry => entry.visitedAt > now - historyLifetime);
}

function enterRoom(roomId, userName, title) {
    sessionStorage.setItem(`room_${roomId}`, JSON.stringify({ userName }));
    const now = Date.now();
    const rooms = recentRooms(now).filter(room => room.id !== roomId);
    rooms.unshift({ id: roomId, name: userName, title, visitedAt: now });
    localStorage.setItem(historyKey, JSON.stringify(rooms));
    renderHistory();
}

let expiryTimer;
function renderHistory() {
    clearTimeout(expiryTimer);
    const rooms = recentRooms();
    const serialized = JSON.stringify(rooms);
    if (localStorage.getItem(historyKey) !== serialized) {
        localStorage.setItem(historyKey, serialized);
    }
    const list = document.getElementById('history-list');
    list.replaceChildren();
    document.getElementById('history-panel').style.display = rooms.length ? 'block' : 'none';
    if (!rooms.length) return;

    for (const room of rooms) {
        const card = document.createElement('div');
        card.className = 'history-card';
        card.innerHTML = `
            <div class="hist-info"><h3></h3><p></p></div>
            <div class="hist-actions">
                <button class="btn-secondary">내 시간표</button>
                <button class="btn-primary">결과 보기</button>
            </div>`;
        const date = new Date(room.visitedAt);
        const stamp = `${date.getMonth() + 1}/${date.getDate()} ${date.getHours()}:${String(date.getMinutes()).padStart(2, '0')}`;
        card.querySelector('h3').textContent = room.title || `방 ID: ${room.id}`;
        card.querySelector('p').textContent = `${room.title ? room.id+" · " : ""}내 이름: ${room.name} | 최근 접속: ${stamp}`;
        card.querySelector('.btn-secondary').onclick = () => prefill(room);
        card.querySelector('.btn-primary').onclick = () => {
            if(modern(room.id) && !session(room.id).userName) prefill(room,'result');
            else location.href=urlFor('result',room.id);
        };
        list.appendChild(card);
    }
    const nextExpiry = Math.min(...rooms.map(room => room.visitedAt)) + historyLifetime;
    expiryTimer = setTimeout(renderHistory, Math.max(0, nextExpiry - Date.now()));
}

window.addEventListener('pageshow', renderHistory);
window.addEventListener('storage', event => {
    if (event.key === historyKey || event.key === null) renderHistory();
});


let destination='schedule';
function prefill(entry,page='schedule'){
    destination=page;
    $('join-code').value=entry.id;
    $('join-name').value=entry.name;
    $('join-pw').value='';
    $('join-btn').textContent=page==='result'?'결과 보기':'입장하기';
    $('join-pw').focus();
}

document.addEventListener('DOMContentLoaded',async()=>{
    renderHistory();
    $('join-code').value=room;
    if(room){
        const visited=recentRooms().find(h=>h.id===room);
        if(visited)$('join-name').value=visited.name;
        $('join-pw').focus();
    }
    $('join-code').oninput=()=>{destination='schedule';$('join-btn').textContent='입장하기';};
    const startDay=$('start-day'), deadlineField=$('deadline');
    startDay.value=datePart(new Date());
    function syncDeadline(){
        deadlineField.min=startDay.value ? startDay.value+'T00:00' : '';
    }
    startDay.addEventListener('input',syncDeadline);
    startDay.addEventListener('change',syncDeadline);
    window.addEventListener('pageshow',syncDeadline);
    syncDeadline();
    $('copy-btn').onclick=()=>copyText($('generated-link').value);
    $('join-btn').onclick=async()=>{
        const id=$('join-code').value.trim(), password=$('join-pw').value, name=$('join-name').value.trim();
        if(!id||!password||!name) return alert('방 코드와 비밀번호, 이름을 입력해 주세요.');
        $('join-btn').disabled=true;
        try{
            let title;
            if(modern(id)) title=await access('join',id,password,name);
            else {
                const {data,error}=await supabaseClient.from('rooms').select('password').eq('id',id).single();
                if(error||!data||data.password!==password)throw new Error('방 코드와 비밀번호를 확인해 주세요.');
            }
            enterRoom(id,name,title);
            location.href=urlFor(destination,id);
        }catch(e){alert(errorText(e));}
        finally{$('join-btn').disabled=false;}
    };

    const minutes=$('minutes');
    function showLength(){
        const n=minutes.valueAsNumber;
        $('duration-note').textContent=minutes.validity.valid && Number.isInteger(n)
            ? durationText(n)+' 회의 · 첫 칸 09:00–'+clock(540+n)+' · 하루 '+Math.floor(DAY/n)+'칸'
            : '1분부터 840분(14시간)까지 정수로 입력해 주세요.';
    }
    function toggleLength(){
        const custom=$('duration').value==='custom';
        $('custom-length').hidden=!custom;
        minutes.disabled=!custom;
        if(custom)showLength();
    }
    $('duration').onchange=()=>{
        toggleLength();
        if(!minutes.disabled)minutes.focus();
    };
    minutes.oninput=showLength;
    toggleLength();

    let ready=false;
    try{
        ready=await rpc('ready','');
        $('room-settings').hidden=!ready;
        $('setup-status').textContent='방 관리 권한은 이 브라우저에 저장됩니다. 팀원마다 다른 이름을 사용해 주세요.';
    }catch(e){
        if(e.code!=='PGRST202' && e.code!=='42883'){
            $('setup-status').textContent='서버 연결을 확인한 뒤 새로고침해 주세요.';
            return;
        }
        $('setup-status').textContent='현재는 기존 요일별 방을 만들 수 있습니다. 날짜와 방장 기능은 Supabase 설정 후 활성화됩니다.';
    }
    $('create-btn').disabled=false;
    $('create-btn').onclick=async()=>{
        const password=$('create-pw').value;
        if(!password) return alert('방 비밀번호를 입력해 주세요.');
        $('create-btn').disabled=true;
        try{
            const random=crypto.randomUUID().replaceAll('-','');
            const id=ready?'px-'+random.slice(0,10):random.slice(0,8);
            const name=$('creator').value.trim();
            if(ready){
                const title=$('room-title').value.trim(), start=$('start-day').value;
                if(!name||!title||!start)throw new Error('방 제목, 방장 이름, 시작일을 입력해 주세요.');
                const custom=$('duration').value==='custom';
                if(custom && !minutes.reportValidity())return;
                const duration=custom?minutes.valueAsNumber:Number($('duration').value);
                syncDeadline();
                if(!deadlineField.validity.valid){
                    deadlineField.closest('details').open=true;
                    deadlineField.focus();
                    if(deadlineField.validity.rangeUnderflow)throw new Error('제출 마감은 시작일('+start+')부터 설정할 수 있어요.');
                    deadlineField.reportValidity();
                    return;
                }
                const deadline=deadlineField.value?new Date(deadlineField.value):null;
                if(deadline && deadline<=new Date())throw new Error('마감은 현재보다 늦게 설정해 주세요.');
                await access('create',id,password,name,{title,start,deadline,
                    duration,roster:rosterNames($('roster').value)});
                enterRoom(id,name,title);
            }else{
                const {error}=await supabaseClient.from('rooms').insert([{id,password}]);
                if(error)throw error;
            }
            $('go-room').hidden=!ready;
            $('go-room').href=urlFor('schedule',id);
            $('generated-link').value=new URL(urlFor('index',id),location.href).href;
            $('invite-info').style.display='flex';
            $('join-code').value=id;
            $('join-pw').value=password;
            $('join-name').value=name;
            $('join-code').oninput();
            $('invite-info').scrollIntoView({block:'nearest'});
        }catch(e){alert(errorText(e));}
        finally{$('create-btn').disabled=false;}
    };
});
