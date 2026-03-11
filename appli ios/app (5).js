// ── STATE ─────────────────────────────────────────────────────────
let sb;
let state = {
  user:null, authLoading:true, authTab:'login',
  tab:0, selectedDate:todayStr(),
  profile:{age:25,height:178,weight:80,gender:'homme',goal:'prise_masse',activityLevel:'modere',bodyFat:null,muscleMass:null,boneMass:null,waterPercent:null,visceralFat:null},
  meals:[], drinks:[], sessions:[],
  mealModal:false, mealTab:'aliments', mealSearch:'',
  mealBasket:{}, mealName:'',
  mealIA:{text:'',result:null,error:''},
  platSearch:'', platSelected:null, platQty:'1',
  drinkModal:false, drinkCat:'alcool', drinkQty:{},
  sessionModal:false,
  sessionForm:{name:'',type:'muscu',exercises:[],notes:'',duration:'',restTime:'',intensity:'modere',cardioSport:null,muscleGroup:''},
  newEx:{name:'',sets:'',reps:'',weight:''},
};

function todayStr(){return new Date().toISOString().split('T')[0];}

// ── CALCS ─────────────────────────────────────────────────────────
function calcBMR(p){return p.gender==='homme'?88.362+13.397*p.weight+4.799*p.height-5.677*p.age:447.593+9.247*p.weight+3.098*p.height-4.330*p.age;}
function calcTDEE(p){return Math.round(calcBMR(p)*(ACTIVITIES.find(a=>a.key===p.activityLevel)?.factor??1.55));}
function calcTarget(p){return Math.round(calcTDEE(p)*(1+(GOALS[p.goal]?.factor??0)));}
function calcBMI(p){return(p.weight/((p.height/100)**2)).toFixed(1);}
function bmiCat(b){if(b<18.5)return{label:'Insuffisance',color:'#60a5fa'};if(b<25)return{label:'Normal',color:'#22c55e'};if(b<30)return{label:'Surpoids',color:'#f97316'};return{label:'Obésité',color:'#ef4444'};}
function macroSplit(cal,goal){
  if(goal==='seche')return{p:Math.round(cal*.40/4),c:Math.round(cal*.30/4),f:Math.round(cal*.30/9)};
  if(goal==='prise_masse')return{p:Math.round(cal*.30/4),c:Math.round(cal*.45/4),f:Math.round(cal*.25/9)};
  return{p:Math.round(cal*.30/4),c:Math.round(cal*.40/4),f:Math.round(cal*.30/9)};
}
function getDerived(){
  const p=state.profile, goal=p.goal;
  const goalInfo=GOALS[goal], goalColor=goalInfo?.color??'#f97316';
  const tdee=calcTDEE(p), target=calcTarget(p);
  const bmi=parseFloat(calcBMI(p)), bmiInfo=bmiCat(bmi);
  const macros=macroSplit(target,goal);
  const totalMealCal=state.meals.reduce((s,m)=>s+(m.calories||0),0);
  const totalDrinkCal=state.drinks.reduce((s,d)=>s+(d.calories||0),0);
  const todayCalories=totalMealCal+totalDrinkCal;
  const todayProtein=state.meals.reduce((s,m)=>s+(m.protein||0),0)+state.drinks.reduce((s,d)=>s+(d.protein||0),0);
  const todayCarbs=state.meals.reduce((s,m)=>s+(m.carbs||0),0)+state.drinks.reduce((s,d)=>s+(d.carbs||0),0);
  const todayFat=state.meals.reduce((s,m)=>s+(m.fat||0),0)+state.drinks.reduce((s,d)=>s+(d.fat||0),0);
  const totalAlcoolCal=state.drinks.reduce((s,d)=>s+(d.alcohol>0?d.calories:0),0);
  const todayCalBurned=state.sessions.filter(s=>(s.session_date||s.date)===state.selectedDate).reduce((sum,s)=>sum+(s.caloriesBurned||0),0);
  const adjustedTarget=goal==='seche'?target+Math.round(todayCalBurned*.5):target+todayCalBurned;
  const realDeficit=adjustedTarget-todayCalories;
  const deficitTooHigh=goal==='seche'&&realDeficit>500&&todayCalories>0;
  const deficitWarning=goal==='seche'&&realDeficit>300&&realDeficit<=500&&todayCalories>0;
  const minProtein=Math.round(p.weight*2);
  const proteinOk=todayProtein>=minProtein*0.85;
  return{goalInfo,goalColor,tdee,target,bmi,bmiInfo,macros,totalMealCal,totalDrinkCal,todayCalories,todayProtein,todayCarbs,todayFat,totalAlcoolCal,todayCalBurned,adjustedTarget,realDeficit,deficitTooHigh,deficitWarning,minProtein,proteinOk};
}

// ── IA LOCALE ─────────────────────────────────────────────────────
function normalizeText(s){return s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/['']/g,"'");}
function analyzeText(text){
  const lower=normalizeText(text);
  let cal=0,p=0,c=0,f=0;const found=[],used=new Set();
  const sorted=[...NUTRITION_DB].sort((a,b)=>Math.max(...b.words.map(w=>w.length))-Math.max(...a.words.map(w=>w.length)));
  for(const item of sorted){
    for(const word of item.words){
      const nw=normalizeText(word),root=nw.split(' ')[0];
      if(lower.includes(nw)&&!used.has(root)){
        let qty=item.portion;
        const gm=lower.match(new RegExp('(\\d+)\\s*(?:g|gr)\\s*(?:de\\s+)?'+nw.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')));
        const nm=lower.match(new RegExp('(\\d+)\\s*(?:x|fois|portions?)\\s*(?:de\\s+)?'+nw.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')));
        if(gm)qty=parseInt(gm[1]);else if(nm)qty=parseInt(nm[1])*item.portion;
        cal+=Math.round(item.cal*qty/100);p+=Math.round(item.p*qty/100);
        c+=Math.round(item.c*qty/100);f+=Math.round(item.f*qty/100);
        found.push(item.label||word);used.add(root);break;
      }
    }
  }
  if(!found.length)return null;
  return{name:text.slice(0,40),calories:cal,protein:p,carbs:c,fat:f,found};
}

// ── SUPABASE ──────────────────────────────────────────────────────
async function loadData(dateStr){
  const d=dateStr||state.selectedDate;
  const dayStart=d+'T00:00:00',dayEnd=d+'T23:59:59';
  const[profRes,mealsRes,drinksRes,sessRes]=await Promise.all([
    sb.from('profiles').select('*').eq('id',state.user.id).single(),
    sb.from('meals').select('*').eq('user_id',state.user.id).gte('created_at',dayStart).lte('created_at',dayEnd),
    sb.from('drinks').select('*').eq('user_id',state.user.id).gte('created_at',dayStart).lte('created_at',dayEnd),
    sb.from('sessions').select('*').eq('user_id',state.user.id).order('created_at',{ascending:false}).limit(30),
  ]);
  if(profRes.data){const d2=profRes.data;state.profile={age:d2.age||25,height:d2.height||178,weight:d2.weight||80,gender:d2.gender||'homme',goal:d2.goal||'prise_masse',activityLevel:d2.activity_level||'modere',bodyFat:d2.body_fat,muscleMass:d2.muscle_mass,boneMass:d2.bone_mass,waterPercent:d2.water_percent,visceralFat:d2.visceral_fat};}
  if(mealsRes.data)state.meals=mealsRes.data.map(m=>({...m,time:m.meal_time}));
  if(drinksRes.data)state.drinks=drinksRes.data.map(d=>({...d,time:d.drink_time}));
  if(sessRes.data)state.sessions=sessRes.data.map(s=>({...s,exercises:Array.isArray(s.exercises)?s.exercises:[]}));
  render();
}
async function saveProfile(){
  const p=state.profile;
  await sb.from('profiles').upsert({id:state.user.id,age:p.age,height:p.height,weight:p.weight,gender:p.gender,goal:p.goal,activity_level:p.activityLevel,body_fat:p.bodyFat,muscle_mass:p.muscleMass,bone_mass:p.boneMass,water_percent:p.waterPercent,visceral_fat:p.visceralFat,updated_at:new Date().toISOString()});
}
async function addMeal(meal){
  const{data}=await sb.from('meals').insert({user_id:state.user.id,name:meal.name,calories:meal.calories,protein:meal.protein,carbs:meal.carbs,fat:meal.fat,category:meal.category||'repas',meal_time:meal.time,created_at:state.selectedDate+'T'+new Date().toTimeString().slice(0,8)}).select().single();
  if(data)state.meals=[...state.meals,{...meal,id:data.id}];
}
async function deleteMeal(id){await sb.from('meals').delete().eq('id',id);state.meals=state.meals.filter(m=>m.id!==id);}
async function addDrink(drink){
  const{data}=await sb.from('drinks').insert({user_id:state.user.id,name:drink.name,calories:drink.calories,alcohol:drink.alcohol||0,protein:drink.protein||0,carbs:drink.carbs||0,fat:drink.fat||0,drink_time:drink.time,created_at:state.selectedDate+'T'+new Date().toTimeString().slice(0,8)}).select().single();
  if(data)state.drinks=[...state.drinks,{...drink,id:data.id}];
}
async function deleteDrink(id){await sb.from('drinks').delete().eq('id',id);state.drinks=state.drinks.filter(d=>d.id!==id);}
async function addSession(session){
  const{data}=await sb.from('sessions').insert({user_id:state.user.id,name:session.name,notes:session.notes,exercises:session.exercises,session_date:session.date,duration:session.duration,intensity:session.intensity,caloriesBurned:session.caloriesBurned}).select().single();
  if(data)state.sessions=[{...session,id:data.id},...state.sessions];
}
async function deleteSession(id){await sb.from('sessions').delete().eq('id',id);state.sessions=state.sessions.filter(s=>s.id!==id);}

// ── HELPERS ───────────────────────────────────────────────────────
function fmtDate(d){
  const today=todayStr(),yest=new Date(Date.now()-86400000).toISOString().split('T')[0];
  if(d===today)return"Aujourd'hui";if(d===yest)return'Hier';
  return new Date(d+'T12:00:00').toLocaleDateString('fr-FR',{weekday:'short',day:'numeric',month:'short'});
}
function shiftDate(days){
  const nd=new Date(state.selectedDate+'T12:00:00');
  nd.setDate(nd.getDate()+days);
  const s=nd.toISOString().split('T')[0];
  if(s<=todayStr()){state.selectedDate=s;loadData(s);}
}
function timeNow(){return new Date().toLocaleTimeString('fr-FR',{hour:'2-digit',minute:'2-digit'});}
function ring(size,pct,color,value,unit='kcal'){
  const r=size/2-8,circ=2*Math.PI*r,dash=Math.min(pct/100,1)*circ;
  return`<div class="ring-wrap" style="width:${size}px;height:${size}px"><svg width="${size}" height="${size}"><circle cx="${size/2}" cy="${size/2}" r="${r}" fill="none" stroke="#1a1a2e" stroke-width="8"/><circle cx="${size/2}" cy="${size/2}" r="${r}" fill="none" stroke="${color}" stroke-width="8" stroke-dasharray="${dash} ${circ}" stroke-linecap="round"/></svg><div class="ring-center"><div class="ring-val" style="color:${color}">${value}</div><div class="ring-unit">${unit}</div></div></div>`;
}
function bar(pct,color,h=6){return`<div class="progress-track"><div class="progress-fill" style="width:${Math.min(pct,100)}%;background:${color};height:${h}px"></div></div>`;}
function datepicker(color){
  const isToday=state.selectedDate===todayStr();
  return`<div class="date-picker"><div class="date-arrow" onclick="shiftDate(-1)">‹</div><div class="date-label" style="color:${color}">📅 ${fmtDate(state.selectedDate)}</div><div class="date-arrow${isToday?' disabled':''}" onclick="shiftDate(1)">›</div></div>`;
}

// ── RENDER ────────────────────────────────────────────────────────
function render(){
  const root=document.getElementById('root');
  if(state.authLoading){root.innerHTML=`<div class="loading"><div class="spinner"></div><div style="font-family:'Bebas Neue',sans-serif;font-size:36px;color:#f97316;letter-spacing:4px">FITTRACK</div></div>`;return;}
  if(!state.user){root.innerHTML=renderAuth();bindAuth();return;}
  root.innerHTML=renderApp();bindApp();
}
function renderAuth(){
  return`<div class="auth-wrap fade-in">
    <div class="auth-logo">FITTRACK</div>
    <div class="auth-sub">NUTRITION · PERFORMANCE · CORPS</div>
    <div class="auth-toggle" style="width:100%">
      <div class="auth-toggle-btn${state.authTab==='login'?' active':''}" onclick="state.authTab='login';render()">Connexion</div>
      <div class="auth-toggle-btn${state.authTab!=='login'?' active':''}" onclick="state.authTab='register';render()">Inscription</div>
    </div>
    <div style="width:100%">
      <div class="input-label">Email</div>
      <input class="input" id="auth-email" type="email" placeholder="ton@email.com" autocomplete="email" style="margin-bottom:12px"/>
      <div class="input-label">Mot de passe</div>
      <input class="input" id="auth-pw" type="password" placeholder="••••••••" autocomplete="current-password" style="margin-bottom:16px"/>
      <div id="auth-error" style="color:#ef4444;font-size:13px;text-align:center;min-height:18px;margin-bottom:10px"></div>
      <button class="btn btn-primary btn-full" id="auth-submit" style="font-size:16px;padding:14px">${state.authTab==='login'?'Se connecter':'Créer mon compte'}</button>
    </div>
  </div>`;
}
function bindAuth(){
  const btn=document.getElementById('auth-submit');
  btn.onclick=async()=>{
    const email=document.getElementById('auth-email').value;
    const pw=document.getElementById('auth-pw').value;
    const err=document.getElementById('auth-error');
    if(!email||!pw){err.textContent='Remplis tous les champs';return;}
    btn.textContent='...';btn.disabled=true;
    if(state.authTab==='login'){
      const{error}=await sb.auth.signInWithPassword({email,password:pw});
      if(error){err.textContent='Email ou mot de passe incorrect';btn.textContent='Se connecter';btn.disabled=false;}
    }else{
      const{error}=await sb.auth.signUp({email,password:pw});
      if(error){err.textContent=error.message;btn.textContent='Créer mon compte';btn.disabled=false;}
      else{err.style.color='#22c55e';err.textContent='✅ Compte créé ! Connecte-toi.';state.authTab='login';setTimeout(()=>render(),1500);}
    }
  };
}

function renderApp(){
  const d=getDerived();
  const TABS=['🏠 Dashboard','🥗 Nutrition','🍺 Boissons','💪 Séances','👤 Profil'];
  return`<div id="app">
    <div class="header">
      <div><div class="logo">FITTRACK</div><div class="logo-sub">NUTRITION · PERFORMANCE · CORPS</div></div>
      <div class="goal-badge" style="color:${d.goalColor};border-color:${d.goalColor}50;background:${d.goalColor}15">${d.goalInfo?.label||''}</div>
    </div>
    <div class="tabs">${TABS.map((t,i)=>`<div class="tab${state.tab===i?' active':''}" onclick="setTab(${i})">${t}</div>`).join('')}</div>
    <div class="screens">
      <div class="screen${state.tab===0?' active':''} fade-in">${renderDashboard(d)}</div>
      <div class="screen${state.tab===1?' active':''} fade-in">${renderNutrition(d)}</div>
      <div class="screen${state.tab===2?' active':''} fade-in">${renderBoissons(d)}</div>
      <div class="screen${state.tab===3?' active':''} fade-in">${renderSeances(d)}</div>
      <div class="screen${state.tab===4?' active':''} fade-in">${renderProfil(d)}</div>
    </div>
  </div>
  ${renderMealModal(d)}${renderDrinkModal(d)}${renderSessionModal(d)}`;
}

function setTab(i){state.tab=i;render();}

function renderDashboard(d){
  const pct=Math.round((d.todayCalories/d.adjustedTarget)*100)||0;
  return`
  <div class="card">
    <div style="display:flex;gap:16px;align-items:center">
      ${ring(110,pct,d.goalColor,d.todayCalories)}
      <div style="flex:1">
        <div style="display:flex;align-items:center;gap:8px;margin-bottom:4px">
          <span class="muted">Objectif</span>
          ${d.todayCalBurned>0?`<span style="font-size:10px;color:var(--purple);font-weight:700;background:var(--purple)15;padding:2px 8px;border-radius:10px">+sport</span>`:''}
        </div>
        <div style="font-family:'Bebas Neue',sans-serif;font-size:32px;line-height:1">${d.adjustedTarget} <span style="font-size:12px;color:var(--muted)">kcal</span></div>
        <div style="font-size:12px;margin-top:4px;color:${d.todayCalories>d.adjustedTarget?'#ef4444':d.realDeficit>500?'#f97316':'#22c55e'}">
          ${d.todayCalories>d.adjustedTarget?`+${d.todayCalories-d.adjustedTarget} kcal au-dessus`:`${d.realDeficit} kcal restantes`}
        </div>
        ${bar(pct,d.todayCalories>d.adjustedTarget?'#ef4444':d.goalColor)}
      </div>
    </div>
    ${d.todayCalBurned>0?`<div class="alert alert-purple" style="margin-top:10px;margin-bottom:0"><span style="color:var(--purple);font-weight:600;font-size:12px">🔥 Sport : -${d.todayCalBurned} kcal · Objectif ajusté ${d.goalInfo?.label==='Sèche'?'(+50%)':'(+100%)'}</span></div>`:''}
    ${d.deficitTooHigh?`<div class="alert alert-red" style="margin-top:8px;margin-bottom:0"><div style="color:#ef4444;font-weight:700;font-size:13px">⚠️ Déficit trop élevé !</div><div style="color:#ef4444;font-size:11px;margin-top:3px">Tu es à -${d.realDeficit} kcal. Risque catabolisme. Mange encore ${d.realDeficit-500} kcal.</div></div>`:''}
    ${d.deficitWarning?`<div class="alert alert-orange" style="margin-top:8px;margin-bottom:0"><span style="color:#f97316;font-size:12px;font-weight:600">🟡 Déficit élevé : -${d.realDeficit} kcal — pense aux protéines</span></div>`:''}
    ${d.totalAlcoolCal>0?`<div class="alert alert-orange" style="margin-top:8px;margin-bottom:0"><span style="color:#f97316;font-size:12px;font-weight:600">🍺 Alcool : ${d.totalAlcoolCal} kcal</span></div>`:''}
  </div>
  <div class="card-row">
    ${[{l:'Protéines',v:d.todayProtein,t:d.macros.p,c:'#ef4444'},{l:'Glucides',v:d.todayCarbs,t:d.macros.c,c:'#f97316'},{l:'Lipides',v:d.todayFat,t:d.macros.f,c:'#eab308'}].map(m=>`
    <div class="card" style="text-align:center;padding:12px">
      <div class="small">${m.l}</div>
      <div style="font-family:'Bebas Neue',sans-serif;font-size:22px;color:${m.c};line-height:1.2">${m.v}<span style="font-size:10px;color:var(--muted)">g</span></div>
      ${bar((m.v/m.t)*100,m.c,4)}
      <div class="small" style="margin-top:4px">/ ${m.t}g</div>
    </div>`).join('')}
  </div>
  <div class="card" style="border-color:${d.proteinOk?'#22c55e30':'#ef444430'};background:${d.proteinOk?'#22c55e08':'#ef444408'}">
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px">
      <div>
        <div style="color:${d.proteinOk?'#22c55e':'#ef4444'};font-weight:700;font-size:13px">${d.proteinOk?'✅':'⚠️'} Protéines min : ${d.minProtein}g/j</div>
        <div class="small" style="margin-top:2px">${d.todayProtein}g mangés · 2g × ${state.profile.weight}kg</div>
      </div>
      <div style="font-family:'Bebas Neue',sans-serif;font-size:28px;color:${d.proteinOk?'#22c55e':'#ef4444'}">${Math.round((d.todayProtein/d.minProtein)*100)}%</div>
    </div>
    ${bar((d.todayProtein/d.minProtein)*100,d.proteinOk?'#22c55e':'#ef4444')}
    ${!d.proteinOk&&d.todayProtein>0?`<div style="color:#ef4444;font-size:11px;margin-top:8px">Il te manque ${d.minProtein-d.todayProtein}g → poulet, thon, oeufs ou whey !</div>`:''}
  </div>
  <div class="card-row">
    <div class="card" style="text-align:center"><div class="muted">IMC</div><div style="font-family:'Bebas Neue',sans-serif;font-size:28px;color:${d.bmiInfo.color}">${d.bmi}</div><div style="font-size:11px;color:${d.bmiInfo.color}">${d.bmiInfo.label}</div></div>
    <div class="card" style="text-align:center"><div class="muted">TDEE</div><div style="font-family:'Bebas Neue',sans-serif;font-size:28px;color:var(--purple)">${d.tdee}</div><div class="muted">kcal/jour</div></div>
  </div>
  ${state.profile.bodyFat?`<div class="card"><div class="section-title">Composition corporelle</div><div style="display:flex;gap:8px;flex-wrap:wrap">${[{l:'Masse grasse',v:state.profile.bodyFat,u:'%',c:'#f97316'},{l:'Masse muscu.',v:state.profile.muscleMass,u:'kg',c:'#22c55e'},{l:'Eau',v:state.profile.waterPercent,u:'%',c:'#38bdf8'},{l:'Masse oss.',v:state.profile.boneMass,u:'kg',c:'#a855f7'}].filter(x=>x.v).map(s=>`<div class="stat-box"><div class="stat-val" style="color:${s.c}">${s.v}${s.u}</div><div class="small">${s.l}</div></div>`).join('')}</div></div>`:''}
  <div style="text-align:center;padding:12px 0 20px"><span style="color:var(--muted);font-size:12px;cursor:pointer" onclick="sb.auth.signOut()">Se déconnecter · ${state.user?.email}</span></div>`;
}

function renderNutrition(d){
  return`
  <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">
    <div class="page-title" style="color:${d.goalColor}">NUTRITION</div>
    <button class="btn btn-primary btn-sm" onclick="openMealModal()">+ Repas</button>
  </div>
  ${datepicker(d.goalColor)}
  <div class="card">
    <div style="display:flex;justify-content:space-between;margin-bottom:4px">
      <span class="muted">Repas du jour</span>
      <span style="font-weight:600;font-size:13px">${d.totalMealCal} / ${d.adjustedTarget} kcal</span>
    </div>
    ${bar((d.totalMealCal/d.adjustedTarget)*100,d.goalColor)}
  </div>
  ${state.meals.length===0?`<div class="card" style="text-align:center;padding:40px 20px"><div style="font-size:48px;margin-bottom:12px">🍽️</div><div class="muted" style="margin-bottom:16px">Aucun repas enregistré</div><button class="btn btn-primary" onclick="openMealModal()">Ajouter un repas</button></div>`:
  state.meals.map(meal=>`
  <div class="card" style="display:flex;align-items:center;gap:12px">
    <div style="width:48px;height:48px;border-radius:12px;background:var(--bg3);display:flex;align-items:center;justify-content:center;font-size:22px;flex-shrink:0">${meal.category==='snack'?'🍎':'🍽️'}</div>
    <div style="flex:1;min-width:0">
      <div style="font-weight:600;margin-bottom:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${meal.name}</div>
      <div class="small" style="margin-bottom:6px">${meal.time||''}</div>
      <div style="display:flex;gap:5px;flex-wrap:wrap">
        <span class="chip">${meal.calories} kcal</span>
        ${meal.protein>0?`<span class="chip" style="color:#ef4444">P:${meal.protein}g</span>`:''}
        ${meal.carbs>0?`<span class="chip" style="color:#f97316">G:${meal.carbs}g</span>`:''}
        ${meal.fat>0?`<span class="chip" style="color:#eab308">L:${meal.fat}g</span>`:''}
      </div>
    </div>
    <div style="color:var(--muted);font-size:24px;cursor:pointer;padding:4px;flex-shrink:0" onclick="deleteMealUI(${meal.id})">×</div>
  </div>`).join('')}
  <div style="height:20px"></div>`;
}

function renderBoissons(d){
  const totalUnites=state.drinks.reduce((s,dr)=>s+(dr.alcohol||0),0)/10;
  return`
  <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px">
    <div class="page-title">BOISSONS</div>
    <button class="btn btn-sm" style="background:#f9731615;color:#f97316;border:1px solid #f9731640" onclick="openDrinkModal()">+ Boisson</button>
  </div>
  <div class="card-row">
    <div class="card" style="text-align:center"><div class="muted">Calories</div><div style="font-family:'Bebas Neue',sans-serif;font-size:28px;color:#f97316">${d.totalDrinkCal}</div><div class="muted">kcal auj.</div></div>
    <div class="card" style="text-align:center"><div class="muted">Unités alcool</div><div style="font-family:'Bebas Neue',sans-serif;font-size:28px;color:#eab308">${totalUnites.toFixed(1)}</div><div class="muted">aujourd'hui</div></div>
  </div>
  ${totalUnites>2?`<div class="alert alert-red">⚠️ <span style="color:#ef4444;font-size:13px;font-weight:600">+2 unités d'alcool — impact sur récupération musculaire</span></div>`:''}
  ${state.drinks.length===0?`<div class="card" style="text-align:center;padding:40px 20px"><div style="font-size:48px;margin-bottom:12px">🥤</div><div class="muted">Aucune boisson aujourd'hui</div></div>`:
  state.drinks.map(dr=>`
  <div class="card" style="display:flex;align-items:center;justify-content:space-between">
    <div style="flex:1"><div style="font-weight:600">${dr.name}</div><div class="small">${dr.time||''}${dr.alcohol>0?` · ${dr.alcohol}g alc.`:''}${dr.protein>0?` · P:${dr.protein}g`:''}</div></div>
    <div style="color:#f97316;font-weight:700;margin-right:12px">${dr.calories} kcal</div>
    <div style="color:var(--muted);font-size:24px;cursor:pointer" onclick="deleteDrinkUI(${dr.id})">×</div>
  </div>`).join('')}
  <div style="height:20px"></div>`;
}

function renderSeances(d){
  return`
  <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">
    <div class="page-title">SÉANCES</div>
    <button class="btn btn-primary btn-sm" onclick="openSessionModal()">+ Séance</button>
  </div>
  ${datepicker(d.goalColor)}
  ${state.sessions.length===0?`<div class="card" style="text-align:center;padding:40px 20px"><div style="font-size:48px;margin-bottom:12px">💪</div><div class="muted" style="margin-bottom:16px">Aucune séance enregistrée</div><button class="btn btn-primary" onclick="openSessionModal()">Créer une séance</button></div>`:
  state.sessions.map(s=>`
  <div class="card">
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">
      <div style="font-weight:700;font-size:15px">${s.name}</div>
      <div style="display:flex;align-items:center;gap:10px">
        <span class="muted" style="font-size:11px">${s.session_date||s.date||''}</span>
        <span style="color:var(--muted);font-size:22px;cursor:pointer" onclick="deleteSessionUI(${s.id})">×</span>
      </div>
    </div>
    <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:${(s.exercises||[]).length>0?'8':'0'}px">
      ${s.duration?`<span class="chip">⏱ ${s.duration}min</span>`:''}
      ${s.caloriesBurned>0?`<span class="chip" style="color:var(--purple);border-color:var(--purple)30;background:var(--purple)10">🔥 -${s.caloriesBurned} kcal</span>`:''}
      ${s.intensity?`<span class="chip" style="color:${s.intensity==='intense'?'#ef4444':s.intensity==='modere'?'#f97316':'#22c55e'}">${s.intensity==='intense'?'🔥 Intense':s.intensity==='modere'?'💪 Modérée':'😌 Faible'}</span>`:''}
    </div>
    ${(s.exercises||[]).map(ex=>`<div class="ex-row"><span style="font-size:13px">${ex.name}</span><span class="muted">${ex.sets}×${ex.reps}${ex.weight?` @ ${ex.weight}kg`:''}</span></div>`).join('')}
    ${s.notes?`<div class="muted" style="margin-top:8px;font-style:italic;font-size:12px">${s.notes}</div>`:''}
  </div>`).join('')}
  <div style="height:20px"></div>`;
}

function renderProfil(d){
  return`
  <div class="page-title" style="margin-bottom:16px">PROFIL</div>
  <div class="card">
    <div class="section-title">Objectif</div>
    <div class="goal-grid">
      ${Object.entries(GOALS).map(([k,g])=>`
      <div class="goal-btn" style="border-color:${state.profile.goal===k?g.color:'var(--border2)'};background:${state.profile.goal===k?g.color+'20':'var(--bg3)'}" onclick="setGoal('${k}')">
        <div style="display:flex;justify-content:space-between">
          <span style="color:${g.color};font-weight:700;font-size:13px">${g.label}</span>
          ${state.profile.goal===k?`<span style="color:${g.color}">✓</span>`:''}
        </div>
        <div class="small" style="margin-top:4px">${k==='seche'?'Déficit -15%':k==='prise_masse'?'Surplus +12%':k==='recompo'?'Maintien calorique':'Équilibre'}</div>
      </div>`).join('')}
    </div>
  </div>
  <div class="card">
    <div class="section-title">Mensurations</div>
    <div class="grid-2" style="margin-bottom:12px">
      ${[{l:'Âge (ans)',k:'age'},{l:'Taille (cm)',k:'height'},{l:'Poids (kg)',k:'weight'}].map(f=>`
      <div><div class="input-label">${f.l}</div><input class="input" type="number" inputmode="decimal" value="${state.profile[f.k]||''}" onchange="updateProfile('${f.k}',parseFloat(this.value)||this.value)"/></div>`).join('')}
    </div>
    <div class="input-label" style="margin-bottom:8px">Sexe</div>
    <div style="display:flex;gap:10px">
      ${[{k:'homme',l:'👨 Homme'},{k:'femme',l:'👩 Femme'}].map(g=>`
      <div style="flex:1;height:44px;display:flex;align-items:center;justify-content:center;border-radius:var(--radius-sm);border:2px solid ${state.profile.gender===g.k?d.goalColor:'var(--border2)'};background:${state.profile.gender===g.k?d.goalColor+'20':'var(--bg3)'};cursor:pointer;font-weight:700;font-size:14px;color:${state.profile.gender===g.k?d.goalColor:'var(--muted)'}" onclick="updateProfile('gender','${g.k}')">${g.l}</div>`).join('')}
    </div>
  </div>
  <div class="card">
    <div class="section-title">Niveau d'activité</div>
    ${ACTIVITIES.map(a=>`
    <div class="activity-item" onclick="updateProfile('activityLevel','${a.key}')">
      <div><div style="color:${state.profile.activityLevel===a.key?d.goalColor:'var(--text)'};font-weight:${state.profile.activityLevel===a.key?'700':'400'}">${a.label}</div><div class="small">${a.desc}</div></div>
      ${state.profile.activityLevel===a.key?`<span style="color:${d.goalColor};font-size:18px">✓</span>`:''}
    </div>`).join('')}
  </div>
  <div class="card">
    <div class="section-title">Balance corporelle (optionnel)</div>
    <div class="grid-2">
      ${[{l:'Masse grasse (%)',k:'bodyFat'},{l:'Masse musculaire (kg)',k:'muscleMass'},{l:'Eau (%)',k:'waterPercent'},{l:'Masse osseuse (kg)',k:'boneMass'},{l:'Graisse viscérale',k:'visceralFat'}].map(f=>`
      <div><div class="input-label">${f.l}</div><input class="input" type="number" inputmode="decimal" placeholder="—" value="${state.profile[f.k]||''}" onchange="updateProfile('${f.k}',this.value?parseFloat(this.value):null)"/></div>`).join('')}
    </div>
  </div>
  <div class="card" style="border-color:${d.goalColor}30;background:${d.goalColor}08">
    <div style="color:${d.goalColor};font-weight:700;font-size:13px;margin-bottom:12px">RÉSUMÉ CALCULÉ</div>
    ${[{l:'BMR',v:`${Math.round(calcBMR(state.profile))} kcal`},{l:'TDEE',v:`${d.tdee} kcal`},{l:'Objectif '+d.goalInfo?.label,v:`${d.target} kcal`},{l:'Protéines cibles',v:`${d.macros.p}g`},{l:'Glucides cibles',v:`${d.macros.c}g`},{l:'Lipides cibles',v:`${d.macros.f}g`}].map(s=>`
    <div class="profile-row"><span class="muted">${s.l}</span><span style="font-weight:600">${s.v}</span></div>`).join('')}
  </div>
  <div style="height:20px"></div>`;
}

// ── MEAL MODAL ─────────────────────────────────────────────────────
function renderMealModal(d){
  if(!state.mealModal)return'';
  const basket=state.mealBasket;
  const basketKeys=Object.keys(basket);
  const totals=basketKeys.reduce((acc,name)=>{
    const a=ALIMENTS_DB.find(x=>x.name===name);if(!a)return acc;
    const g=(parseFloat(basket[name])||100)/100;
    return{calories:acc.calories+Math.round(a.cal*g),protein:acc.protein+Math.round(a.p*g),carbs:acc.carbs+Math.round(a.c*g),fat:acc.fat+Math.round(a.f*g)};
  },{calories:0,protein:0,carbs:0,fat:0});
  const filtered=state.mealSearch?ALIMENTS_DB.filter(a=>a.name.toLowerCase().includes(state.mealSearch.toLowerCase())):ALIMENTS_DB;
  const filteredPlats=state.platSearch?PLATS_DB.filter(p=>p.name.toLowerCase().includes(state.platSearch.toLowerCase())):PLATS_DB;

  return`<div class="modal-overlay open" onclick="if(event.target===this)closeMealModal()">
    <div class="modal">
      <div class="modal-header">
        <div style="font-family:'Bebas Neue',sans-serif;font-size:24px;letter-spacing:2px">AJOUTER UN REPAS</div>
        <div class="modal-close" onclick="closeMealModal()">✕</div>
      </div>
      <div class="tab-group">
        ${[{k:'aliments',l:'🥦 Aliments'},{k:'plat',l:'🍽️ Plat'},{k:'ia',l:'✨ IA'}].map(t=>`<div class="tab-btn${state.mealTab===t.k?' active':''}" onclick="state.mealTab='${t.k}';renderModal()">${t.l}</div>`).join('')}
      </div>
      ${state.mealTab==='aliments'?renderAlimentsTab(d,filtered,basket,totals,basketKeys):''}
      ${state.mealTab==='plat'?renderPlatTab(d,filteredPlats):''}
      ${state.mealTab==='ia'?renderIATab(d):''}
    </div>
  </div>`;
}

function renderAlimentsTab(d,filtered,basket,totals,basketKeys){
  return`
  <input class="input" placeholder="🔍 Rechercher..." value="${state.mealSearch}" oninput="state.mealSearch=this.value;renderModal()" style="margin-bottom:10px" autocorrect="off" autocapitalize="off"/>
  ${basketKeys.length>0?`<div class="alert alert-green" style="margin-bottom:10px"><div style="display:flex;justify-content:space-between"><span style="color:#22c55e;font-weight:700">${basketKeys.length} aliment${basketKeys.length>1?'s':''} sélectionnés</span><span style="color:#22c55e;font-weight:900;font-size:16px">${totals.calories} kcal</span></div><div class="small">P:${totals.protein}g · G:${totals.carbs}g · L:${totals.fat}g</div></div>`:''}
  <div class="scroll-list">
    ${filtered.map(a=>{
      const sel=!!basket[a.name];
      return`<div class="aliment-item" onclick="toggleAliment('${a.name}')">
        <div class="aliment-emoji">${a.emoji}</div>
        <div style="flex:1">
          <div style="font-weight:${sel?'700':'400'};color:${sel?d.goalColor:'var(--text)'};font-size:14px">${a.name}</div>
          <div class="small">${a.cal} kcal · P:${a.p}g G:${a.c}g L:${a.f}g / 100g</div>
        </div>
        <div class="aliment-check${sel?' checked':''}">${sel?'<span style="color:#000;font-size:10px;font-weight:900">✓</span>':''}</div>
      </div>
      ${sel?`<div style="display:flex;align-items:center;gap:8px;padding:8px 0 10px 44px">
        <span class="small">Qté :</span>
        <input class="input" type="number" inputmode="decimal" value="${basket[a.name]||100}" style="width:80px;text-align:center;font-weight:700;color:${d.goalColor};padding:6px" onchange="state.mealBasket['${a.name}']=this.value;renderModal()" onclick="this.select()"/>
        <span class="small">g = ${Math.round(a.cal*(parseFloat(basket[a.name]||100)/100))} kcal</span>
      </div>`:''}`;
    }).join('')}
  </div>
  ${basketKeys.length>0?`<div style="margin-top:12px;border-top:1px solid var(--border);padding-top:12px">
    <input class="input" placeholder="Nom du repas (ex: Déjeuner)" value="${state.mealName||''}" oninput="state.mealName=this.value" style="margin-bottom:10px"/>
    <button class="btn btn-primary btn-full" onclick="confirmMealBasket()" style="background:${d.goalColor}">✓ Ajouter · ${totals.calories} kcal</button>
  </div>`:''}`;
}

function renderPlatTab(d,filteredPlats){
  if(state.platSelected){
    const p=state.platSelected,qty=parseFloat(state.platQty)||1;
    const factor=p.unit==='100g'?qty/100:qty;
    return`<div class="alert" style="background:${d.goalColor}15;border-color:${d.goalColor}40;margin-bottom:12px">
      <div style="font-weight:700;font-size:16px;margin-bottom:10px">${p.emoji} ${p.name}</div>
      <div class="ia-result-macros">
        ${[{l:'Calories',v:Math.round(p.cal*factor),c:d.goalColor,u:'kcal'},{l:'Protéines',v:Math.round(p.p*factor),c:'#ef4444',u:'g'},{l:'Glucides',v:Math.round(p.c*factor),c:'#f97316',u:'g'},{l:'Lipides',v:Math.round(p.f*factor),c:'#eab308',u:'g'}].map(s=>`<div style="text-align:center"><div style="font-family:'Bebas Neue',sans-serif;font-size:22px;color:${s.c}">${s.v}</div><div class="small">${s.u}</div><div class="small">${s.l}</div></div>`).join('')}
      </div>
      <div style="display:flex;align-items:center;gap:10px;margin-top:10px">
        <span class="small">Quantité (${p.unit}) :</span>
        <input class="input" type="number" inputmode="decimal" value="${state.platQty}" style="flex:1;text-align:center;font-weight:700;color:${d.goalColor}" onchange="state.platQty=this.value;renderModal()"/>
      </div>
    </div>
    <div style="display:flex;gap:10px">
      <button class="btn btn-ghost" style="flex:1" onclick="state.platSelected=null;renderModal()">← Retour</button>
      <button class="btn btn-primary" style="flex:1;background:${d.goalColor}" onclick="confirmPlat()">✓ Ajouter</button>
    </div>`;
  }
  return`<input class="input" placeholder="🔍 Rechercher un plat..." value="${state.platSearch}" oninput="state.platSearch=this.value;renderModal()" style="margin-bottom:10px" autocorrect="off" autocapitalize="off"/>
  <div class="scroll-list">
    ${filteredPlats.map(p=>`<div class="aliment-item" onclick='selectPlat(${JSON.stringify(p).replace(/'/g,"&#39;")})'>
      <div class="aliment-emoji">${p.emoji}</div>
      <div style="flex:1"><div style="font-size:14px;font-weight:500">${p.name}</div><div class="small">${p.cal} kcal · P:${p.p}g G:${p.c}g L:${p.f}g / ${p.unit}</div></div>
      <div style="color:var(--muted);font-size:20px">›</div>
    </div>`).join('')}
  </div>`;
}

function renderIATab(d){
  return`<div class="muted" style="margin-bottom:6px">Décris ton repas en texte libre 🤖</div>
  <div class="small" style="margin-bottom:10px">Ex: "200g poulet riz" · "kebab frites" · "kinder bueno"</div>
  <textarea class="input" id="ia-text" rows="3" placeholder="Décris ton repas..." style="resize:none;margin-bottom:12px">${state.mealIA.text||''}</textarea>
  ${!state.mealIA.result?`<button class="btn btn-primary btn-full" onclick="analyzeIALocal()" style="background:${d.goalColor}">✨ Calculer les calories</button>`:''}
  ${state.mealIA.error?`<div style="color:#ef4444;font-size:13px;text-align:center;margin-top:10px">${state.mealIA.error}</div>`:''}
  ${state.mealIA.result?`<div class="alert" style="background:${d.goalColor}15;border-color:${d.goalColor}40;margin-bottom:12px">
    <div style="font-weight:700;margin-bottom:4px">${state.mealIA.result.name}</div>
    <div class="small" style="margin-bottom:10px">Détecté : ${state.mealIA.result.found?.join(', ')}</div>
    <div class="ia-result-macros">
      ${[{l:'Calories',v:state.mealIA.result.calories,c:d.goalColor,u:'kcal'},{l:'Protéines',v:state.mealIA.result.protein,c:'#ef4444',u:'g'},{l:'Glucides',v:state.mealIA.result.carbs,c:'#f97316',u:'g'},{l:'Lipides',v:state.mealIA.result.fat,c:'#eab308',u:'g'}].map(s=>`<div style="text-align:center"><div style="font-family:'Bebas Neue',sans-serif;font-size:22px;color:${s.c}">${s.v}</div><div class="small">${s.u}</div><div class="small">${s.l}</div></div>`).join('')}
    </div>
  </div>
  <div style="display:flex;gap:10px">
    <button class="btn btn-ghost" style="flex:1" onclick="state.mealIA={text:'',result:null,error:''};renderModal()">← Modifier</button>
    <button class="btn btn-primary" style="flex:1;background:${d.goalColor}" onclick="confirmIA()">✓ Ajouter</button>
  </div>`:''}`;
}

// ── DRINK MODAL ────────────────────────────────────────────────────
function renderDrinkModal(d){
  if(!state.drinkModal)return'';
  const cats={alcool:BOISSONS_ALCOOL,soft:BOISSONS_SOFT,shaker:BOISSONS_SHAKER};
  const list=cats[state.drinkCat];
  const hasItems=Object.values(state.drinkQty).some(v=>v>0);
  return`<div class="modal-overlay open" onclick="if(event.target===this)closeDrinkModal()">
    <div class="modal">
      <div class="modal-header">
        <div style="font-family:'Bebas Neue',sans-serif;font-size:24px;letter-spacing:2px">BOISSONS</div>
        <div class="modal-close" onclick="closeDrinkModal()">✕</div>
      </div>
      <div class="tab-group">
        ${[{k:'alcool',l:'🍺 Alcool'},{k:'soft',l:'🥤 Softs'},{k:'shaker',l:'💪 Shakers'}].map(t=>`<div class="tab-btn${state.drinkCat===t.k?' active':''}" onclick="state.drinkCat='${t.k}';renderModal()">${t.l}</div>`).join('')}
      </div>
      <div class="scroll-list">
        ${list.map((dr,i)=>{
          const key=state.drinkCat+'_'+i,qty=state.drinkQty[key]||0;
          return`<div class="drink-row">
            <div style="flex:1"><div style="font-weight:500">${dr.name}</div><div class="small">${dr.cal} kcal${dr.alcohol?` · ${dr.alcohol}g alc.`:''}${dr.protein?` · P:${dr.protein}g`:''}</div></div>
            <div style="display:flex;align-items:center;gap:10px">
              <button class="counter-btn" style="background:var(--bg3);border:1px solid var(--border2);color:var(--text)" onclick="setDrinkQty('${key}',${qty-1})">−</button>
              <span class="counter-val">${qty}</span>
              <button class="counter-btn" style="background:var(--accent);color:#000" onclick="setDrinkQty('${key}',${qty+1})">+</button>
            </div>
          </div>`;
        }).join('')}
      </div>
      ${hasItems?`<div style="margin-top:12px;border-top:1px solid var(--border);padding-top:12px"><button class="btn btn-primary btn-full" onclick="confirmDrinks()">✓ Ajouter les boissons</button></div>`:''}
    </div>
  </div>`;
}

// ── SESSION MODAL ──────────────────────────────────────────────────
function renderSessionModal(d){
  if(!state.sessionModal)return'';
  const sf=state.sessionForm;
  const dur=parseInt(sf.duration)||0;
  let estCal=0;
  if(sf.type==='cardio'&&sf.cardioSport)estCal=Math.round(sf.cardioSport.met*(state.profile.weight||80)*(dur/60));
  else{const iF=sf.intensity==='faible'?5:sf.intensity==='intense'?9:7;estCal=Math.round((state.profile.weight||80)*(iF/60)*dur);}
  return`<div class="modal-overlay open" onclick="if(event.target===this)closeSessionModal()">
    <div class="modal">
      <div class="modal-header">
        <div style="font-family:'Bebas Neue',sans-serif;font-size:24px;letter-spacing:2px">NOUVELLE SÉANCE</div>
        <div class="modal-close" onclick="closeSessionModal()">✕</div>
      </div>
      <div class="tab-group">
        ${[{k:'muscu',l:'💪 Musculation'},{k:'cardio',l:'🏃 Cardio'}].map(t=>`<div class="tab-btn${sf.type===t.k?' active':''}" onclick="state.sessionForm={...state.sessionForm,type:'${t.k}',name:'',cardioSport:null};renderModal()">${t.l}</div>`).join('')}
      </div>
      <div class="input-label">Nom de la séance</div>
      <input class="input" placeholder="${sf.type==='cardio'?'Ex: Footing matin':'Ex: Push Day'}" value="${sf.name||''}" oninput="state.sessionForm.name=this.value" style="margin-bottom:12px"/>
      ${sf.type==='cardio'?`
      <div class="input-label" style="margin-bottom:8px">Sport</div>
      <div class="sport-grid">
        ${CARDIO_SPORTS.map(s=>`<div class="sport-chip${sf.cardioSport?.name===s.name?' selected':''}" onclick="state.sessionForm.cardioSport=${JSON.stringify(s)};if(!state.sessionForm.name)state.sessionForm.name='${s.name}';renderModal()">${s.name}</div>`).join('')}
      </div>`:
      `<div class="input-label" style="margin-bottom:8px">Groupe musculaire</div>
      <div style="display:flex;overflow-x:auto;gap:8px;padding-bottom:8px;scrollbar-width:none;margin-bottom:12px">
        ${MUSCLE_GROUPS.map(g=>`<div class="sport-chip${sf.muscleGroup===g?' selected':''}" onclick="state.sessionForm.muscleGroup='${g}';renderModal()" style="white-space:nowrap">${g}</div>`).join('')}
      </div>`}
      <div class="grid-2" style="margin-bottom:12px">
        <div><div class="input-label">Durée (min)</div><input class="input" type="number" inputmode="decimal" placeholder="45" value="${sf.duration||''}" oninput="state.sessionForm.duration=this.value;renderModal()"/></div>
        ${sf.type==='muscu'?`<div><div class="input-label">Repos entre séries (sec)</div><input class="input" type="number" inputmode="decimal" placeholder="90" value="${sf.restTime||''}" oninput="state.sessionForm.restTime=this.value"/></div>`:'<div></div>'}
      </div>
      ${sf.type==='muscu'?`<div class="input-label" style="margin-bottom:8px">Intensité</div>
      <div class="intensity-group">
        ${[{k:'faible',l:'😌 Faible',c:'#22c55e'},{k:'modere',l:'💪 Modérée',c:'#f97316'},{k:'intense',l:'🔥 Intense',c:'#ef4444'}].map(i=>`<div class="intensity-btn" style="color:${sf.intensity===i.k?i.c:'var(--muted)'};border-color:${sf.intensity===i.k?i.c:'var(--border2)'};background:${sf.intensity===i.k?i.c+'20':'var(--bg3)'}" onclick="state.sessionForm.intensity='${i.k}';renderModal()">${i.l}</div>`).join('')}
      </div>`:''}
      ${dur>0?`<div class="alert alert-purple" style="margin-bottom:12px"><span style="color:var(--purple);font-weight:700">🔥 Estimation : ~${estCal} kcal brûlées</span></div>`:''}
      ${sf.type==='muscu'?`
      <div style="border-top:1px solid var(--border);padding-top:12px;margin-bottom:12px">
        <div class="section-title">EXERCICES</div>
        ${sf.exercises.map((ex,i)=>`<div class="ex-row"><span style="font-size:13px">${ex.name} — ${ex.sets}×${ex.reps}${ex.weight?` @ ${ex.weight}kg`:''}</span><span style="color:var(--muted);cursor:pointer;font-size:18px" onclick="removeEx(${i})">×</span></div>`).join('')}
        <div class="grid-2" style="margin-top:10px;gap:8px">
          <div><div class="input-label">Exercice</div><input class="input" id="ex-name" placeholder="Développé couché" value="${state.newEx.name||''}"/></div>
          <div><div class="input-label">Séries × Reps</div><div style="display:flex;gap:6px"><input class="input" id="ex-sets" type="number" inputmode="decimal" placeholder="4" style="width:50%" value="${state.newEx.sets||''}"/><input class="input" id="ex-reps" type="number" inputmode="decimal" placeholder="10" style="width:50%" value="${state.newEx.reps||''}"/></div></div>
          <div><div class="input-label">Charge (kg)</div><input class="input" id="ex-weight" type="number" inputmode="decimal" placeholder="80" value="${state.newEx.weight||''}"/></div>
          <div style="display:flex;align-items:flex-end"><button class="btn btn-ghost btn-full" onclick="addEx()">+ Ajouter</button></div>
        </div>
      </div>`:''}
      <textarea class="input" id="sess-notes" rows="2" placeholder="Notes (optionnel)" style="resize:none;margin-bottom:12px">${sf.notes||''}</textarea>
      <button class="btn btn-primary btn-full" onclick="confirmSession()" style="background:${d.goalColor}">✓ Enregistrer la séance</button>
    </div>
  </div>`;
}

// ── ACTIONS ───────────────────────────────────────────────────────
function renderModal(){
  const d=getDerived();
  const m=document.querySelector('.modal-overlay');
  if(!m)return;
  if(state.mealModal){m.outerHTML=renderMealModal(d);}
  else if(state.drinkModal){m.outerHTML=renderDrinkModal(d);}
  else if(state.sessionModal){m.outerHTML=renderSessionModal(d);}
}
function openMealModal(){state.mealModal=true;state.mealTab='aliments';state.mealSearch='';state.mealBasket={};state.mealName='';state.mealIA={text:'',result:null,error:''};state.platSelected=null;state.platSearch='';state.platQty='1';render();}
function closeMealModal(){state.mealModal=false;render();}
function openDrinkModal(){state.drinkModal=true;state.drinkQty={};render();}
function closeDrinkModal(){state.drinkModal=false;render();}
function openSessionModal(){state.sessionModal=true;state.sessionForm={name:'',type:'muscu',exercises:[],notes:'',duration:'',restTime:'',intensity:'modere',cardioSport:null,muscleGroup:''};state.newEx={name:'',sets:'',reps:'',weight:''};render();}
function closeSessionModal(){state.sessionModal=false;render();}
function setTab(i){state.tab=i;render();}
function toggleAliment(name){
  if(state.mealBasket[name])delete state.mealBasket[name];
  else state.mealBasket[name]=100;
  renderModal();
}
function selectPlat(p){state.platSelected=p;state.platQty='1';renderModal();}
function analyzeIALocal(){
  const el=document.getElementById('ia-text');
  const text=el?el.value:state.mealIA.text;
  state.mealIA.text=text;
  const r=analyzeText(text);
  if(!r){state.mealIA.error='Aucun aliment reconnu. Essaie "poulet riz" ou "kebab frites"';state.mealIA.result=null;}
  else{state.mealIA.result=r;state.mealIA.error='';}
  renderModal();
}
async function confirmMealBasket(){
  const basket=state.mealBasket;
  const basketKeys=Object.keys(basket);
  if(!basketKeys.length)return;
  const totals=basketKeys.reduce((acc,name)=>{
    const a=ALIMENTS_DB.find(x=>x.name===name);if(!a)return acc;
    const g=(parseFloat(basket[name])||100)/100;
    return{calories:acc.calories+Math.round(a.cal*g),protein:acc.protein+Math.round(a.p*g),carbs:acc.carbs+Math.round(a.c*g),fat:acc.fat+Math.round(a.f*g)};
  },{calories:0,protein:0,carbs:0,fat:0});
  const meal={name:state.mealName||basketKeys.join(', '),calories:totals.calories,protein:totals.protein,carbs:totals.carbs,fat:totals.fat,category:'repas',time:timeNow()};
  await addMeal(meal);state.mealModal=false;render();
}
async function confirmPlat(){
  if(!state.platSelected)return;
  const p=state.platSelected,qty=parseFloat(state.platQty)||1;
  const factor=p.unit==='100g'?qty/100:qty;
  const meal={name:`${p.name}${qty!==1?` (×${qty})`:''}`,calories:Math.round(p.cal*factor),protein:Math.round(p.p*factor),carbs:Math.round(p.c*factor),fat:Math.round(p.f*factor),category:'repas',time:timeNow()};
  await addMeal(meal);state.mealModal=false;render();
}
async function confirmIA(){
  const r=state.mealIA.result;if(!r)return;
  await addMeal({...r,category:'repas',time:timeNow()});
  state.mealModal=false;render();
}
function setDrinkQty(key,val){state.drinkQty[key]=Math.max(0,val);renderModal();}
async function confirmDrinks(){
  const cats={alcool:BOISSONS_ALCOOL,soft:BOISSONS_SOFT,shaker:BOISSONS_SHAKER};
  const promises=[];
  for(const[key,qty]of Object.entries(state.drinkQty)){
    if(qty<=0)continue;
    const[cat,idx]=key.split('_');
    const dr=cats[cat][parseInt(idx)];
    for(let i=0;i<qty;i++)promises.push(addDrink({...dr,time:timeNow()}));
  }
  await Promise.all(promises);state.drinkModal=false;render();
}
function addEx(){
  const name=document.getElementById('ex-name')?.value;
  const sets=document.getElementById('ex-sets')?.value;
  const reps=document.getElementById('ex-reps')?.value;
  const weight=document.getElementById('ex-weight')?.value;
  if(!name||!sets||!reps)return;
  state.sessionForm.exercises=[...state.sessionForm.exercises,{name,sets,reps,weight}];
  state.newEx={name:'',sets:'',reps:'',weight:''};renderModal();
}
function removeEx(i){state.sessionForm.exercises=state.sessionForm.exercises.filter((_,j)=>j!==i);renderModal();}
async function confirmSession(){
  const sf=state.sessionForm;
  const notes=document.getElementById('sess-notes')?.value||sf.notes||'';
  const dur=parseInt(sf.duration)||0;
  let calBurned=0;
  if(sf.type==='cardio'&&sf.cardioSport)calBurned=Math.round(sf.cardioSport.met*(state.profile.weight||80)*(dur/60));
  else{const iF=sf.intensity==='faible'?5:sf.intensity==='intense'?9:7;calBurned=Math.round((state.profile.weight||80)*(iF/60)*dur);}
  const session={name:sf.name||(sf.cardioSport?.name||'Séance'),notes,exercises:sf.exercises,date:state.selectedDate,duration:sf.duration,intensity:sf.intensity,caloriesBurned:calBurned};
  await addSession(session);state.sessionModal=false;render();
}
async function deleteMealUI(id){await deleteMeal(id);render();}
async function deleteDrinkUI(id){await deleteDrink(id);render();}
async function deleteSessionUI(id){await deleteSession(id);render();}
function setGoal(k){state.profile.goal=k;saveProfile();render();}
function updateProfile(k,v){state.profile[k]=v;saveProfile();render();}

function bindApp(){
  // nothing needed, events are inline
}

// ── INIT ──────────────────────────────────────────────────────────
window.addEventListener('DOMContentLoaded',async()=>{
  sb=supabase.createClient(SUPABASE_URL,SUPABASE_KEY);
  render();
  const{data:{session}}=await sb.auth.getSession();
  state.user=session?.user??null;
  state.authLoading=false;
  if(state.user)await loadData();
  else render();
  sb.auth.onAuthStateChange(async(_,session)=>{
    const wasUser=!!state.user;
    state.user=session?.user??null;
    if(state.user&&!wasUser){state.authLoading=false;await loadData();}
    else if(!state.user){state.authLoading=false;render();}
  });
});
