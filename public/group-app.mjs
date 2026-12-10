import { PLAYER_COLORS, groupOutcome, rocketLevels } from './group-model.mjs';

const slug = location.pathname.match(/^\/g\/([A-Za-z0-9_-]{8,64})\/?$/)?.[1];
const api = `/api/g/${slug}`;
const $ = id => document.getElementById(id);
const current = new Date();
let month = `${current.getFullYear()}-${String(current.getMonth()+1).padStart(2,'0')}`;
let selected = null, summary = null, rows = [], revision = null;
const color = player => PLAYER_COLORS[player.colorIndex % PLAYER_COLORS.length];
const esc = value => String(value).replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const months = delta => { const [y,m] = month.split('-').map(Number); const d = new Date(Date.UTC(y,m-1+delta,1)); return d.toISOString().slice(0,7); };
async function get(path) { const response = await fetch(path, { cache:'no-store' }); if (!response.ok) throw new Error(`HTTP ${response.status}`); return response.json(); }
function rowHtml(player, value) { return `<div class="score-row"><span><i class="swatch" style="background:${color(player)}"></i>${esc(player.name)}</span><strong>${value == null ? '—' : value}</strong></div>`; }
function renderDay(date) {
  if (!summary) return;
  selected=date;
  const result=groupOutcome(date,rows,summary.players,summary.today);
  const dayRows=rows.filter(row=>row.gameDate===date);
  const dive=dayRows[0]?.diveNumber;
  $('selected-date').textContent=`SELECTED DIVE / ${date}`;
  $('selected-title').textContent=dive ? `DIVE #${dive}` : 'NO SCORES YET';
  const names=result.leaders.map(id=>summary.players.find(player=>player.userId===id)?.name).filter(Boolean);
  $('selected-status').textContent=result.state==='pending' ? 'Waiting for scores.' : result.state==='tie' ? `${result.final?'Final':'Current'} tie: ${names.join(' & ')}` : `${result.final?'Winner':'Current leader'}: ${names.join(', ')}`;
  $('selected-scores').innerHTML=summary.players.filter(player=>player.periods.some(period=>period.joinedOn<=date&&(period.leftOn==null||date<period.leftOn))).map(player=>rowHtml(player,dayRows.find(row=>row.userId===player.userId)?.score)).join('');
  document.querySelectorAll('.calendar button[data-date]').forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.date===date)));
}
function render() {
  $('group-title').textContent=summary.title;
  document.title=`${summary.title} · Daily Dive`;
  $('calendar-title').textContent=new Date(`${month}-01T12:00:00Z`).toLocaleDateString('en-US',{month:'long',year:'numeric',timeZone:'UTC'}).toUpperCase();
  $('legend').innerHTML=summary.players.map(player=>`<span><i style="background:${color(player)}"></i>${esc(player.name)}</span>`).join('')+'<span><i style="background:#ebc66e"></i>TIE</span><span><i style="background:#547482"></i>PENDING</span>';
  const [y,m]=month.split('-').map(Number), offset=new Date(Date.UTC(y,m-1,1)).getUTCDay(), count=new Date(Date.UTC(y,m,0)).getUTCDate();
  const cells=Array.from({length:offset},()=>'<span class="empty"></span>');
  for(let day=1;day<=count;day++){
    const date=`${month}-${String(day).padStart(2,'0')}`;
    const outcome=groupOutcome(date,rows,summary.players,summary.today);
    const leader=summary.players.find(player=>player.userId===outcome.leaders[0]);
    const tint=leader?color(leader):'#d9f9ff';
    const mark=outcome.state==='tie'?'TIE':outcome.state==='leader'?(leader?.name||'LEADER'):'·';
    cells.push(`<button type="button" data-date="${date}" data-state="${outcome.state}" style="--day-color:${tint}" aria-label="${date}: ${esc(mark)}" aria-pressed="false"><span class="number">${String(day).padStart(2,'0')}</span><span class="mark">${esc(mark)}</span></button>`);
  }
  $('calendar').innerHTML=cells.join('');
  $('calendar').querySelectorAll('button[data-date]').forEach(button=>button.addEventListener('click',()=>renderDay(button.dataset.date)));
  $('rockets').innerHTML=rocketLevels(summary.players).map(player=>`<div class="rocket" title="${esc(player.name)}: ${player.monthPoints} points"><span class="label">${esc(player.name)}</span><div class="ship" style="--height:${player.ratio};--player-color:${color(player)}"></div></div>`).join('');
  $('month-scores').innerHTML=summary.players.map(player=>rowHtml(player,`${player.monthPoints} pts · ${player.monthWins} wins`)).join('');
  $('all-time').innerHTML=summary.players.map(player=>`<article class="player" style="border-top:3px solid ${color(player)}"><h3>${esc(player.name)}</h3><b>${player.wins}</b> wins<p>${player.points} total points<br>Best: ${player.best??'—'}</p></article>`).join('');
  $('ties').textContent=`${summary.ties} ties · ${summary.completedDays} completed dives`;
  const chosen=selected?.startsWith(month)?selected:(summary.today.startsWith(month)?summary.today:`${month}-01`);
  renderDay(chosen);
}
async function load(){ try { const [s,data]=await Promise.all([get(`${api}/summary?month=${month}`),get(`${api}/scores?month=${month}`)]);summary=s;rows=data.scores;render(); } catch { $('calendar').textContent='Scores are unavailable right now. Please try again later.'; } }
$('previous').addEventListener('click',()=>{month=months(-1);selected=null;load()});
$('next').addEventListener('click',()=>{month=months(1);selected=null;load()});
async function refresh(){try{const version=await get(`${api}/version`);if(!summary) month=version.today.slice(0,7);else if(summary.today===selected&&month===summary.today.slice(0,7)&&month!==version.today.slice(0,7)) month=version.today.slice(0,7);if(version.revision!==revision||version.today!==summary?.today){revision=version.revision;await load()}}catch{}}
document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh()});
setInterval(()=>{if(!document.hidden)refresh()},60000);
refresh();
