/* ============ STATE ============ */
// escape ข้อความก่อนใส่ใน innerHTML — กันลูกค้าใส่ <script>/<img onerror> ในชื่อ/ที่อยู่ แล้วไปรันในหน้า admin
function esc(v){return String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}
// อนุญาตเฉพาะลิงก์ https (กัน javascript: URL)
function safeUrl(u){try{const x=new URL(String(u||''));return x.protocol==='https:'?esc(x.href):'';}catch(e){return '';}}
// ===== AUTH =====
const API = 'https://3d-printer-production.up.railway.app';
let currentUser = null;
let authToken = null;

// โหลด token จาก localStorage ถ้ามี
function decodeJWT(token){
  try{
    const b64 = token.split('.')[1].replace(/-/g,'+').replace(/_/g,'/');
    const json = decodeURIComponent(atob(b64).split('').map(c=>'%'+('00'+c.charCodeAt(0).toString(16)).slice(-2)).join(''));
    return JSON.parse(json);
  }catch(e){ return null; }
}
function initAuth(){
  const saved = localStorage.getItem('p3d_token');
  if(saved){
    try{
      authToken = saved;
      const payload = decodeJWT(saved);
      if(!payload) throw new Error('decode failed');
      if(payload.exp * 1000 > Date.now()){
        currentUser = { id:payload.id, name:payload.name, email:payload.email, role:payload.role, picture:payload.picture };
        setupUserNav();
        // restore หน้าที่อยู่ก่อน refresh
        const lastPage = localStorage.getItem('p3d_lastpage') || 'print';
        if(lastPage === 'admin' && currentUser.role === 'admin'){
          showAdmin();
        } else {
          const section = ['print','orders','quotes'].includes(lastPage) ? lastPage : 'print';
          showPage('pg-app');
          showApp(section, null);
          showSidebarBottom();
        }
        fetchUserData();
        return;
      } else {
        localStorage.removeItem('p3d_token');
      }
    }catch(e){
      console.warn('initAuth decode error:', e.message);
    }
  }
}

async function fetchUserData(){
  if(!authToken) return;
  try{
    const r = await fetch(`${API}/auth/me`, { headers:{ Authorization:`Bearer ${authToken}` }});
    if(r.ok){
      const u = await r.json();
      currentUser = { ...currentUser, ...u };
      addresses = u.addresses || [];
      setupUserNav();
      renderAddrs();
    } else if(r.status === 401){
      localStorage.removeItem('p3d_token');
      currentUser = null; authToken = null;
      showPage('pg-landing');
    }
  }catch(e){ console.warn('fetchUserData:', e.message); }
}

function startGoogleLogin(){
  const err=document.getElementById('auth-error');
  err.style.display='none';
  // โหลด Google script แบบ dynamic แล้วค่อย login
  if(window.google?.accounts?.id){
    _doGoogleLogin();
  } else {
    const s=document.createElement('script');
    s.src='https://accounts.google.com/gsi/client';
    s.onload=_doGoogleLogin;
    s.onerror=()=>{ err.style.display='block'; err.textContent='⚠ โหลด Google ไม่สำเร็จ กรุณาตรวจสอบ internet'; };
    document.head.appendChild(s);
  }
}
function _doGoogleLogin(){
  try{
    google.accounts.id.initialize({
      client_id:'46408304526-91okji37nbvj2cvo4ftsuln7mlnu2pu5.apps.googleusercontent.com',
      callback:handleGoogleLogin,
      ux_mode:'popup',
    });
    google.accounts.id.prompt((n)=>{
      if(n.isNotDisplayed()||n.isSkippedMoment()){
        const d=document.createElement('div');
        d.style.cssText='position:fixed;opacity:0;pointer-events:none';
        document.body.appendChild(d);
        google.accounts.id.renderButton(d,{theme:'outline',size:'large'});
        setTimeout(()=>d.querySelector('[role=button]')?.click(),200);
      }
    });
  }catch(e){
    const err=document.getElementById('auth-error');
    err.style.display='block'; err.textContent='⚠ '+e.message;
  }
}

async function handleGoogleLogin(response){
  document.getElementById('auth-loading').style.display='block';
  document.getElementById('auth-error').style.display='none';
  try{
    const r = await fetch(`${API}/auth/google`, {
      method:'POST',
      headers:{'Content-Type':'application/json'},
      body: JSON.stringify({ credential: response.credential })
    });
    const data = await r.json();
    if(!r.ok) throw new Error(data.error || 'Login failed');

    authToken = data.token;
    currentUser = data.user;
    localStorage.setItem('p3d_token', authToken);
    addresses = [];
    document.getElementById('auth-loading').style.display='none';
    setupUserNav();
    showPage('pg-app'); showApp('print',null); showSidebarBottom();
    fetchUserData();
    uploadPendingModels();
    const after=window._afterLogin; window._afterLogin=null;
    if(typeof after==='function') setTimeout(after,50);
  }catch(e){
    document.getElementById('auth-loading').style.display='none';
    document.getElementById('auth-error').style.display='block';
    document.getElementById('auth-error').textContent = '⚠ ' + e.message;
  }
}

/* ===== Guest mode: ดูราคาได้โดยไม่ต้อง login — ขอ login ตอนสั่งพิมพ์/บันทึก/ดูประวัติ ===== */
function requireLogin(reason, after){
  window._afterLogin=after||null;
  window._loginFromApp=document.getElementById('pg-app').classList.contains('on');
  gotoLogin();
  const r=document.getElementById('auth-reason'); if(r) r.textContent=reason||'เข้าสู่ระบบเพื่อใช้งาน';
  const back=document.getElementById('auth-back'); if(back) back.style.display=window._loginFromApp?'block':'none';
}
function backFromLogin(){
  window._afterLogin=null;
  showPage('pg-app'); showApp('print',null);
}
function accountTap(){
  if(!currentUser){ requireLogin('เข้าสู่ระบบเพื่อดูบัญชีและประวัติคำสั่งซื้อ'); return; }
  document.getElementById('user-menu').classList.toggle('on');
}
function startApp(){ showPage('pg-app'); showApp('print',null); showSidebarBottom(); }
function uploadPendingModels(){
  (typeof models!=='undefined'?models:[]).filter(m=>m.pendingUpload&&!m.fileUrl).forEach(m=>{m.pendingUpload=false;m.uploading=true;uploadFileToCloud(m);});
  if(typeof renderModelsList==='function') renderModelsList();
}
// รอไฟล์อัปโหลดเสร็จก่อนบันทึกออเดอร์ (สูงสุด 90 วินาที)
async function waitForUploads(statusEl){
  const t0=Date.now();
  while(models.some(m=>m.uploading)&&Date.now()-t0<90000){
    if(statusEl) statusEl.textContent='กำลังอัปโหลดไฟล์โมเดล รอสักครู่...';
    await new Promise(r=>setTimeout(r,500));
  }
}

function gotoLogin(){
  // reset สถานะหน้า login ทุกครั้ง
  const r=document.getElementById('auth-reason'); if(r) r.textContent='เข้าสู่ระบบเพื่อใช้งาน';
  const back=document.getElementById('auth-back'); if(back) back.style.display='none';
  document.getElementById('auth-loading').style.display='none';
  document.getElementById('auth-error').style.display='none';
  document.getElementById('auth-error').textContent='';
  showPage('pg-login');
}

function logout(){
  currentUser = null; authToken = null;
  localStorage.removeItem('p3d_token');
  localStorage.removeItem('p3d_lastpage');
  if(window.google?.accounts?.id) google.accounts.id.disableAutoSelect();
  setTimeout(setupUserNav,0);
  document.getElementById('user-menu').classList.remove('on');
  document.getElementById('nav-r').style.display='flex';
  document.getElementById('nav-user').style.display='none';
  // reset หน้า login ให้สะอาด
  const ld=document.getElementById('auth-loading');
  const er=document.getElementById('auth-error');
  if(ld) ld.style.display='none';
  if(er){ er.style.display='none'; er.textContent=''; }
  showPage('pg-landing');
}

function setupUserNav(){
  const asi0=document.getElementById('admin-sidebar-item');
  document.querySelectorAll('.sidebar-logout-btn').forEach(b=>{
    b.textContent=currentUser?'ออกจากระบบ':'เข้าสู่ระบบ';
    b.onclick=currentUser?logout:()=>requireLogin('เข้าสู่ระบบด้วย Google');
  });
  if(!currentUser){
    document.getElementById('nav-r').style.display='flex';
    document.getElementById('nav-user').style.display='none';
    const sbn=document.getElementById('sidebar-name'); if(sbn) sbn.textContent='ผู้เยี่ยมชม';
    const sbr=document.getElementById('sidebar-role'); if(sbr) sbr.textContent='ยังไม่ได้เข้าสู่ระบบ';
    const sba=document.getElementById('sidebar-avatar'); if(sba) sba.textContent='?';
    if(asi0) asi0.style.display='none';
    return;
  }
  const sbr=document.getElementById('sidebar-role'); if(sbr) sbr.textContent=currentUser.role==='admin'?'ผู้ดูแลร้าน':'ผู้ใช้งาน';
  document.getElementById('nav-r').style.display='none';
  document.getElementById('nav-user').style.display='flex';
  const av = document.getElementById('user-avatar');
  if(av){
    if(currentUser.picture){
      av.innerHTML=`<img src="${safeUrl(currentUser.picture)}" alt="" referrerpolicy="no-referrer" style="width:30px;height:30px;border-radius:50%;object-fit:cover">`;
    } else {
      av.textContent=(currentUser.name||'U')[0].toUpperCase();
    }
  }
  const sba = document.getElementById('sidebar-avatar');
  if(sba){
    if(currentUser.picture){
      sba.innerHTML=`<img src="${safeUrl(currentUser.picture)}" alt="" referrerpolicy="no-referrer" style="width:30px;height:30px;border-radius:50%;object-fit:cover">`;
    } else {
      sba.textContent=(currentUser.name||'U')[0].toUpperCase();
    }
  }
  const sbn = document.getElementById('sidebar-name'); if(sbn) sbn.textContent=currentUser.name;
  document.getElementById('menu-name').textContent=currentUser.name;
  document.getElementById('admin-menu-item').style.display=currentUser.role==='admin'?'block':'none';
  const asi = document.getElementById('admin-sidebar-item'); if(asi) asi.style.display=currentUser.role==='admin'?'flex':'none';
}

// API helper
async function apiCall(method, path, body){
  const opts = { method, headers:{'Content-Type':'application/json'} };
  if(authToken) opts.headers.Authorization = `Bearer ${authToken}`;
  if(body) opts.body = JSON.stringify(body);
  const r = await fetch(`${API}${path}`, opts);
  const data = await r.json();
  if(!r.ok) throw new Error(data.error || 'API error');
  return data;
}
// สำเนาการตั้งค่าร้าน (ราคา/วัสดุ) ไว้แสดงผลเร็ว ๆ เท่านั้น — ราคาและสิทธิ์จริงเซิร์ฟเวอร์ตรวจเองทุกครั้ง
try{localStorage.removeItem('p3d_admin');}catch(e){}
let adminSettings=JSON.parse(localStorage.getItem('p3d_settings_cache')||'{}');
let orders=[];
let quotes=JSON.parse(localStorage.getItem('p3d_quotes')||'[]');
let addresses=JSON.parse(localStorage.getItem('p3d_addrs')||'[]');
let coupons=[]; // admin โหลดจาก server (/admin/coupons) — ไม่เก็บรายการโค้ดไว้ในเบราว์เซอร์ลูกค้า
let activeCoupon=null;
let orderFilter='all';
let selectedAddrIdx=-1;
let modelItems=[];

function applyAdminSettingsDefaults(s){
  if(s.fdmEnabled===undefined) s.fdmEnabled=true;
  if(s.slaEnabled===undefined) s.slaEnabled=true;
  if(!s.timeRate||s.timeRate<30) s.timeRate=40;
  if(!s.fdmMats) s.fdmMats={PLA:{on:true,rate:1.50},PETG:{on:true,rate:1.80},ASA:{on:true,rate:2.20},TPU:{on:true,rate:2.50}};
  if(!s.slaMats) s.slaMats={Standard:{on:true,rate:3.50},'H-Clear':{on:true,rate:4.50},'ABS-Like':{on:true,rate:5.00},Tough:{on:true,rate:6.00}};
  if(!s.colors) s.colors={'#E8E8E8':{name:'ขาว',on:true},'#1A1A1A':{name:'ดำ',on:true},'#E8530A':{name:'ส้ม',on:true},'#2563EB':{name:'น้ำเงิน',on:true},'#16A34A':{name:'เขียว',on:true},'#DC2626':{name:'แดง',on:true},'#FBBF24':{name:'เหลือง',on:true},'#9333EA':{name:'ม่วง',on:true}};
  if(!s.colorMatrix){
    s.colorMatrix={};
    const allMats=[...Object.keys(s.fdmMats),...Object.keys(s.slaMats)];
    allMats.forEach(mat=>{ s.colorMatrix[mat]={}; Object.keys(s.colors).forEach(hex=>{ s.colorMatrix[mat][hex]=true; }); });
  }
  return s;
}
applyAdminSettingsDefaults(adminSettings);
// โหลด adminSettings จาก MongoDB ทุกครั้ง เพื่อให้ user เห็น settings จริงจาก admin
fetch(API+'/settings/admin').then(r=>r.json()).then(data=>{
  if(data&&Object.keys(data).length>0){
    adminSettings=applyAdminSettingsDefaults(data);
    localStorage.setItem('p3d_settings_cache',JSON.stringify(adminSettings));
    buildMaterialGrid();buildColorRow();recalc();
    // อัปเดต landing material grid จาก adminSettings
    const desc={PLA:'FDM — ราคาประหยัด',PETG:'FDM — ทนกว่า ใช้งานจริง',ASA:'FDM — ทนแดด UV',TPU:'FDM — ยืดหยุ่น',Standard:'SLA — ละเอียดสูง ผิวเรียบ','H-Clear':'SLA — โปร่งใส','ABS-Like':'SLA — ทนความร้อน',Tough:'SLA — แข็งแรงพิเศษ'};
    const grid=document.getElementById('landing-mat-grid');
    if(grid){
      const allMats={...adminSettings.fdmMats,...adminSettings.slaMats};
      grid.innerHTML=Object.entries(allMats).filter(([,m])=>m.on!==false).map(([name,m])=>
        `<div class="mat-showcase"><h4>${esc(name)}</h4><p>${esc(desc[name]||'')}</p><div class="mpt">฿${Number(m.rate).toFixed(2)}/g</div></div>`
      ).join('');
    }
  }
}).catch(()=>{});

/* ============ AUTH ============ */
function gotoLanding(){showPage('pg-landing');setupUserNav();}
function showSidebarBottom(){
  ['sidebar-bottom-el','sidebar-bottom-orders','sidebar-bottom-quotes'].forEach(id=>{
    const el=document.getElementById(id);if(el)el.style.display='block';
  });
  // sync avatar/name to all sidebars
  if(currentUser){
    ['orders','quotes'].forEach(s=>{
      const av=document.getElementById('sidebar-avatar-'+s);
      const nm=document.getElementById('sidebar-name-'+s);
      const ai=document.getElementById('admin-sidebar-item'+(s==='orders'?'2':'3'));
      if(av){if(currentUser.picture)av.innerHTML=`<img src="${safeUrl(currentUser.picture)}" alt="" referrerpolicy="no-referrer" style="width:30px;height:30px;border-radius:50%;object-fit:cover">`;else av.textContent=(currentUser.name||'U')[0];}
      if(nm)nm.textContent=currentUser.name||'';
      if(ai)ai.style.display=currentUser.role==='admin'?'flex':'none';
    });
  }
}

function toggleUserMenu(){document.getElementById('user-menu').classList.toggle('on');}
document.addEventListener('click',e=>{if(!e.target.closest('#user-avatar')&&!e.target.closest('#user-menu')&&!e.target.closest('#mobile-nav-user'))document.getElementById('user-menu').classList.remove('on');});
// เมนูบัญชีอยู่ใน nav ด้านบนซึ่งถูกซ่อนในหน้า app → ย้ายไปไว้ที่ body เพื่อให้ปุ่ม "บัญชี" บนมือถือเปิดได้
(()=>{const m=document.getElementById('user-menu');if(m)document.body.appendChild(m);})();

/* ============ PAGE NAV ============ */
function showPage(id){
  document.querySelectorAll('.pg').forEach(p=>p.classList.remove('on'));
  document.getElementById(id).classList.add('on');
  const nav=document.querySelector('.nav');
  if(nav) nav.style.display = id==='pg-app' ? 'none' : '';
  document.body.classList.toggle('in-app', id==='pg-app');
  const sbb=document.getElementById('sidebar-bottom-el');
  if(sbb) sbb.style.display = id==='pg-app' ? 'block' : 'none';
  if(id==='pg-app') requestAnimationFrame(resizeV);
  // push history (try-catch กรณีรันใน iframe)
  try{
    if(history.state?.page !== id){
      history.pushState({page:id}, '', window.location.pathname);
    }
  }catch(e){/* blocked in iframe — ไม่กระทบการทำงาน */}
}

// ปุ่ม back ของ browser
window.addEventListener('popstate',(e)=>{
  let page=e.state?.page||'pg-landing';
  // ถ้า login แล้วและ back ไปหน้า login → ไปหน้า landing แทน
  if(currentUser && page==='pg-login') page='pg-landing';
  document.querySelectorAll('.pg').forEach(p=>p.classList.remove('on'));
  document.getElementById(page)?.classList.add('on');
  const nav=document.querySelector('.nav');
  if(nav) nav.style.display=page==='pg-app'?'none':'';
  document.body.classList.toggle('in-app',page==='pg-app');
  const sbb=document.getElementById('sidebar-bottom-el');
  if(sbb) sbb.style.display=page==='pg-app'?'block':'none';
  // reset login page state ทุกครั้งที่แสดงหน้า login
  if(page==='pg-login'){
    const ld=document.getElementById('auth-loading');
    const er=document.getElementById('auth-error');
    if(ld) ld.style.display='none';
    if(er){ er.style.display='none'; er.textContent=''; }
  }
});
function updateMobileNav(section){
  document.querySelectorAll('.mobile-nav-item').forEach(b=>b.classList.remove('on'));
  const map={print:0,orders:1,quotes:2};
  const items=document.querySelectorAll('.mobile-nav-item');
  if(map[section]!==undefined) items[map[section]]?.classList.add('on');
}
function showApp(section,el){
  if(!currentUser && (section==='orders'||section==='quotes')){
    requireLogin(section==='orders'?'เข้าสู่ระบบเพื่อดูประวัติคำสั่งซื้อ':'เข้าสู่ระบบเพื่อดูใบเสนอราคา',()=>showApp(section,null));
    return;
  }
  localStorage.setItem('p3d_lastpage', section);
  showPage('pg-app');
  document.querySelectorAll('.app-section').forEach(s=>s.style.display='none');
  document.getElementById('app-'+section).style.display='block';
  document.getElementById('save-quote-btn').style.display=section==='print'?'block':'none';
  // sidebar bottom ต้องแสดงเสมอเมื่ออยู่ใน app
  showSidebarBottom();
  // update active nav item across all sidebar instances
  document.querySelectorAll('.snav-item').forEach(s=>s.classList.remove('on'));
  document.querySelectorAll('[id^="snav-'+section+'"]').forEach(s=>s.classList.add('on'));
  updateMobileNav(section);
  document.getElementById('user-menu')?.classList.remove('on');
  if(section==='orders'){renderOrders();requestAnimationFrame(resizeV);}
  if(section==='quotes'){renderQuotes();requestAnimationFrame(resizeV);}
  if(section==='print')requestAnimationFrame(resizeV);
}
function showAdmin(){
  localStorage.setItem('p3d_lastpage', 'admin');
  showPage('pg-admin');renderAdminDashboard();renderAdminOrders();loadCoupons();updateTrashCount();renderMaterialToggles();renderPriceInputs();document.getElementById('user-menu').classList.remove('on');
}
async function debugFetchOrders(){
  const el=document.getElementById('adm-orders-table');
  el.innerHTML='<div style="padding:12px;font-family:var(--mono);font-size:12px;color:var(--muted)">กำลัง fetch /orders ...</div>';
  try{
    const data=await apiCall('GET','/orders');
    el.innerHTML=`<div style="padding:12px;background:var(--surface);border-radius:8px;font-family:var(--mono);font-size:12px;color:var(--green);white-space:pre-wrap;word-break:break-all;max-height:400px;overflow-y:auto"><i class="ic ic-check" aria-hidden="true"></i> response (${Array.isArray(data)?data.length+' items':'not array'}):\n${esc(JSON.stringify(data,null,2).slice(0,3000))}</div>`;
  }catch(e){
    el.innerHTML=`<div style="padding:12px;background:var(--surface);border-radius:8px;font-family:var(--mono);font-size:12px;color:var(--red);white-space:pre-wrap"><i class="ic ic-xcircle" aria-hidden="true"></i> Error: ${esc(e.message)}</div>`;
  }
}

/* ============ COLOR PICKER ============ */
function toggleColorPicker(){document.getElementById('color-picker-popup').classList.toggle('on');}
document.addEventListener('click',e=>{if(!e.target.closest('.sp-section')&&document.getElementById('color-picker-popup'))document.getElementById('color-picker-popup').classList.remove('on');});

/* ============ THREE.JS ============ */
let renderer,scene,camera,meshObj;
let isWire=false;let curColor='#E8E8E8';
let orb={theta:.6,phi:1.0,r:300,tx:0,ty:0,tz:0};
let drag={on:false,sx:0,sy:0};

let _no3D=false;
function _showNo3D(){
  _no3D=true; hideViewerStatus();
  const c=document.getElementById('viewer-canvas'); if(c) c.style.display='none';
  let n=document.getElementById('no3d-note');
  if(!n){ n=document.createElement('div'); n.id='no3d-note'; n.className='no3d-note';
    n.innerHTML='<b>เบราว์เซอร์นี้แสดงภาพ 3D ไม่ได้</b><span>ยังอัปโหลดไฟล์ คำนวณราคา และสั่งพิมพ์ได้ตามปกติ — ถ้าอยากเห็นพรีวิว ให้เปิด “Hardware acceleration” ในการตั้งค่าเบราว์เซอร์ หรือลอง Chrome / Safari</span>';
    document.getElementById('viewer-center')?.appendChild(n); }
}
function initViewer(){
  const canvas=document.getElementById('viewer-canvas');
  if(typeof THREE==='undefined'){
    // three.js ยังไม่มา (เช่น โหลดช้า) → ลองโหลดไฟล์ในเว็บอีกครั้ง
    if(!initViewer._retry){ initViewer._retry=true;
      const s=document.createElement('script'); s.src='vendor/three.min.js';
      s.onload=()=>{ _safe('viewer-retry',initViewer); };
      s.onerror=_showNo3D; document.head.appendChild(s);
      return; }
    _showNo3D(); return; }
  try{ renderer=new THREE.WebGLRenderer({canvas,antialias:true,alpha:true}); }
  catch(e){ console.warn('WebGL unavailable',e); renderer=null; _showNo3D(); return; }
  renderer.setPixelRatio(Math.min(window.devicePixelRatio,2));
  renderer.setClearColor(0xf1eff7,1);
  scene=new THREE.Scene();
  camera=new THREE.PerspectiveCamera(45,1,.01,10000);
  // แสง: ฟ้า/พื้น + ไฟส่องตามกล้อง (หมุนไปมุมไหนก็สว่าง เห็นรายละเอียด) + ไฟขอบด้านหลัง
  scene.add(new THREE.HemisphereLight(0xffffff,0x8a84a0,.6));
  const key=new THREE.DirectionalLight(0xffffff,.75);key.position.set(.6,1,.8);camera.add(key);scene.add(camera);
  const rim=new THREE.DirectionalLight(0xffeedd,.3);rim.position.set(-3,2,-4);scene.add(rim);
  // ฐานพิมพ์ 250×250 mm ช่องละ 10 mm — ช่วยกะขนาดชิ้นงาน
  applyViewerTheme();
  // Hide spinner on init — only show when actually loading
  document.getElementById('viewer-loading').style.display='none';
  resizeV();animateV();
  const c=canvas;
  c.addEventListener('mousedown',e=>{drag.on=true;drag.sx=e.clientX;drag.sy=e.clientY;});
  window.addEventListener('mouseup',()=>{drag.on=false;});
  c.addEventListener('mousemove',e=>{if(!drag.on)return;const dx=e.clientX-drag.sx,dy=e.clientY-drag.sy;if(e.shiftKey){orb.tx-=dx*.3;orb.ty+=dy*.3;}else{orb.theta-=dx*.007;orb.phi=Math.max(.05,Math.min(Math.PI-.05,orb.phi-dy*.007));}drag.sx=e.clientX;drag.sy=e.clientY;});
  c.addEventListener('wheel',e=>{e.preventDefault();orb.r=Math.max(5,Math.min(5000,orb.r+e.deltaY*.4));},{passive:false});
  let t0=[];
  c.addEventListener('touchstart',e=>{t0=[...e.touches];drag.on=e.touches.length===1;if(drag.on){drag.sx=t0[0].clientX;drag.sy=t0[0].clientY;}});
  c.addEventListener('touchend',()=>{drag.on=false;t0=[];});
  c.addEventListener('touchmove',e=>{e.preventDefault();if(e.touches.length===1&&drag.on){const dx=e.touches[0].clientX-drag.sx,dy=e.touches[0].clientY-drag.sy;orb.theta-=dx*.007;orb.phi=Math.max(.05,Math.min(Math.PI-.05,orb.phi-dy*.007));drag.sx=e.touches[0].clientX;drag.sy=e.touches[0].clientY;}else if(e.touches.length===2&&t0.length===2){const d1=Math.hypot(e.touches[0].clientX-e.touches[1].clientX,e.touches[0].clientY-e.touches[1].clientY),d0=Math.hypot(t0[0].clientX-t0[1].clientX,t0[0].clientY-t0[1].clientY);orb.r=Math.max(5,orb.r-(d1-d0)*1.2);t0=[...e.touches];}},{passive:false});
  window.addEventListener('resize',resizeV);
}

function resizeV(){
  const wrap=document.getElementById('viewer-center');
  if(!wrap||!renderer)return;
  const w=wrap.clientWidth||800,h=wrap.clientHeight||600;
  renderer.setSize(w,h,false);
  if(camera){camera.aspect=w/h;camera.updateProjectionMatrix();}
}

function animateV(){if(!renderer)return;requestAnimationFrame(animateV);const sp=Math.sin(orb.phi),cp=Math.cos(orb.phi);camera.position.set(orb.tx+orb.r*sp*Math.sin(orb.theta),orb.ty+orb.r*cp,orb.tz+orb.r*sp*Math.cos(orb.theta));camera.lookAt(orb.tx,orb.ty,orb.tz);renderer.render(scene,camera);}
function resetCam(){orb.theta=.6;orb.phi=1.0;orb.tx=0;orb.tz=0;if(meshObj){const b=new THREE.Box3().setFromObject(meshObj);const s=b.getSize(new THREE.Vector3());const c=b.getCenter(new THREE.Vector3());orb.r=Math.max(s.x,s.y,s.z)*2.5;orb.ty=c.y;}else{orb.r=300;orb.ty=0;}}
function toggleWire(){isWire=!isWire;document.getElementById('wire-btn').classList.toggle('on',isWire);if(meshObj)meshObj.traverse(c=>{if(c.isMesh&&c.material)c.material.wireframe=isWire;});}
function applyColor(hex){curColor=hex;if(meshObj){const col=new THREE.Color(hex);meshObj.traverse(c=>{if(c.isMesh&&c.material)c.material.color.set(col);});}}
function parseSTL(buf){const dv=new DataView(buf);const n=dv.getUint32(80,true);if(84+n*50===buf.byteLength)return parseBin(buf,n,dv);return parseAsc(new TextDecoder().decode(buf));}
function parseBin(buf,n,dv){const pos=new Float32Array(n*9),nor=new Float32Array(n*9);let o=84;for(let i=0;i<n;i++){const nx=dv.getFloat32(o,true),ny=dv.getFloat32(o+4,true),nz=dv.getFloat32(o+8,true);o+=12;for(let v=0;v<3;v++){const b=(i*3+v)*3;pos[b]=dv.getFloat32(o,true);pos[b+1]=dv.getFloat32(o+4,true);pos[b+2]=dv.getFloat32(o+8,true);nor[b]=nx;nor[b+1]=ny;nor[b+2]=nz;o+=12;}o+=2;}const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.BufferAttribute(pos,3));g.setAttribute('normal',new THREE.BufferAttribute(nor,3));return g;}
function parseAsc(txt){const pos=[],nor=[];let nx=0,ny=0,nz=0;for(const ln of txt.split('\n')){const t=ln.trim();if(t.startsWith('facet normal')){const p=t.split(/\s+/);nx=+p[2];ny=+p[3];nz=+p[4];}else if(t.startsWith('vertex')){const p=t.split(/\s+/);pos.push(+p[1],+p[2],+p[3]);nor.push(nx,ny,nz);}}const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.BufferAttribute(new Float32Array(pos),3));g.setAttribute('normal',new THREE.BufferAttribute(new Float32Array(nor),3));return g;}

// กรอบขนาด STL โดยไม่ใช้ three.js → [minX,minY,minZ,maxX,maxY,maxZ]
function stlBounds(buf){
  const dv=new DataView(buf), mn=[Infinity,Infinity,Infinity], mx=[-Infinity,-Infinity,-Infinity];
  const add=(x,y,z)=>{const v=[x,y,z];for(let k=0;k<3;k++){if(v[k]<mn[k])mn[k]=v[k];if(v[k]>mx[k])mx[k]=v[k];}};
  const n=buf.byteLength>=84?dv.getUint32(80,true):0;
  if(84+n*50===buf.byteLength){ for(let i=0,o=84;i<n;i++,o+=50) for(let v=0;v<3;v++){const q=o+12+v*12;add(dv.getFloat32(q,true),dv.getFloat32(q+4,true),dv.getFloat32(q+8,true));} }
  else { const re=/vertex\s+(\S+)\s+(\S+)\s+(\S+)/g, t=new TextDecoder().decode(buf); let m; while((m=re.exec(t))) add(+m[1],+m[2],+m[3]); }
  return isFinite(mn[0])?[...mn,...mx]:null;
}
function loadModel(buf,fname){
  if(_no3D||!scene){ // ไม่มี 3D: ข้ามพรีวิว แต่ยังอ่านขนาดและคำนวณราคาได้
    hideViewerStatus();
    try{ const bb=stlBounds(buf); if(bb){
      orig.x=+(bb[3]-bb[0]).toFixed(3); orig.y=+(bb[4]-bb[1]).toFixed(3); orig.z=+(bb[5]-bb[2]).toFixed(3);
      S.x=orig.x;S.y=orig.y;S.z=orig.z;S.sx=S.sy=S.sz=1; clearP();document.getElementById('pre100').classList.add('on');syncDim(); } }catch(e){console.error(e);}
    return; }
  setViewerStatus('กำลังโหลดโมเดล...');
  setTimeout(()=>{
    try{
      // buf เป็น STL เสมอ (STEP ถูกแปลงเป็น STL แล้ว) — เดิมไฟล์ที่ไม่ใช่ .stl จะได้กล่องปลอม 72×50×99
      let geo=parseSTL(buf);
      geo.computeVertexNormals(); // คำนวณทิศผิวเอง — STL บางไฟล์เก็บ normal เป็น 0 ทำให้โมเดลดำทั้งชิ้น
      geo.computeBoundingBox();const bb=geo.boundingBox;
      geo.translate(-(bb.max.x+bb.min.x)/2,-(bb.max.y+bb.min.y)/2,-(bb.max.z+bb.min.z)/2);
      if(meshObj)scene.remove(meshObj);
      const mat=new THREE.MeshPhongMaterial({color:new THREE.Color(curColor),specular:new THREE.Color(0x222222),shininess:40,wireframe:isWire});
      meshObj=new THREE.Mesh(geo,mat);meshObj.rotation.x=-Math.PI/2;meshObj.updateMatrixWorld(true);scene.add(meshObj);
      meshObj.position.y+=-new THREE.Box3().setFromObject(meshObj).min.y;meshObj.updateMatrixWorld(true);
      const fb=new THREE.Box3().setFromObject(meshObj);const fsz=new THREE.Vector3();fb.getSize(fsz);const fctr=new THREE.Vector3();fb.getCenter(fctr);
      // หลังหมุน -90° บน X: model center อยู่ที่ x=0, y=ครึ่งความสูง, z=0
      orb.r=Math.max(fsz.x,fsz.y,fsz.z)*2.2;
      orb.tx=0; orb.ty=fctr.y; orb.tz=0;
      orb.theta=0.5; orb.phi=1.1;
      orig.x=+fsz.x.toFixed(3);orig.y=+fsz.z.toFixed(3);orig.z=+fsz.y.toFixed(3);
      S.x=orig.x;S.y=orig.y;S.z=orig.z;S.sx=S.sy=S.sz=1;
      clearP();document.getElementById('pre100').classList.add('on');syncDim();
    }catch(e){console.error(e);}
    hideViewerStatus();
  },30);
}

/* ============ DIMENSIONS ============ */
const MAX=245,DENSITY=1.24;
let orig={x:0,y:0,z:0};
let S={x:0,y:0,z:0,sx:1,sy:1,sz:1,locked:true,mat:1.50,matName:'PLA',tech:'fdm',pattern:'Grid',color:'ขาว',qty:1,infill:25,ql:1.0,layerVal:0.16,support:true};

function toggleDim(){const b=document.getElementById('dim-body'),c=document.getElementById('dim-chev');const h=b.style.display==='none';b.style.display=h?'':'none';c.textContent=h?'▼':'▶';}
function toggleLock(){S.locked=!S.locked;const lb=document.getElementById('lock-btn');lb.classList.toggle('on',S.locked);lb.setAttribute('aria-pressed',String(S.locked));}
function syncDim(){
  ['x','y','z'].forEach(a=>{document.getElementById('s'+a).value=S[a].toFixed(3);document.getElementById('sc'+a).value=S['s'+a].toFixed(3);});
  if(meshObj)meshObj.scale.set(S.sx,S.sz,S.sy);
  // อัปเดต m.size ของ active model
  const m=models.find(m=>m.id===activeModelId);
  if(m) m.size=`${S.x.toFixed(1)} × ${S.y.toFixed(1)} × ${S.z.toFixed(1)}`;
  triggerReslice();validate();recalc();
}
function onScale(a){const v=Math.max(.001,parseFloat(document.getElementById('sc'+a).value)||.001);if(S.locked){S.sx=S.sy=S.sz=v;S.x=orig.x*v;S.y=orig.y*v;S.z=orig.z*v;}else{S['s'+a]=v;S[a]=orig[a]*v;}clearP();syncDim();}
function onSize(a){const v=Math.max(0,parseFloat(document.getElementById('s'+a).value)||0);if(orig[a]>0){const sc=v/orig[a];if(S.locked){S.sx=S.sy=S.sz=sc;S.x=orig.x*sc;S.y=orig.y*sc;S.z=orig.z*sc;}else{S[a]=v;S['s'+a]=sc;}}else{S[a]=v;}clearP();syncDim();}
function setP(s,btn){S.sx=S.sy=S.sz=s;S.x=orig.x*s;S.y=orig.y*s;S.z=orig.z*s;clearP();if(btn)btn.classList.add('on');syncDim();}
function fitMax(btn){const big=Math.max(orig.x,orig.y,orig.z);const s=+(MAX/big).toFixed(4);S.sx=S.sy=S.sz=s;S.x=orig.x*s;S.y=orig.y*s;S.z=orig.z*s;clearP();if(btn)btn.classList.add('on');syncDim();}
function clearP(){document.querySelectorAll('.pre-btn').forEach(b=>b.classList.remove('on'));}
function validate(){const ov=['x','y','z'].filter(a=>S[a]>MAX);['x','y','z'].forEach(a=>{const o=S[a]>MAX;document.getElementById('s'+a).classList.toggle('warn',o);document.getElementById('sc'+a).classList.toggle('warn',o);});const wb=document.getElementById('warn-box');if(ov.length){wb.classList.add('on');document.getElementById('warn-txt').textContent='แกน '+ov.map(a=>a.toUpperCase()).join(', ')+' เกิน 245mm';}else wb.classList.remove('on');document.getElementById('cur-size').textContent=S.x.toFixed(1)+' × '+S.y.toFixed(1)+' × '+S.z.toFixed(1)+' mm';}

/* ============ SETTINGS ============ */
function buildMaterialGrid(){
  const mats=adminSettings[S.tech==='fdm'?'fdmMats':'slaMats'];
  const g=document.getElementById('mat-grid');
  const colors=adminSettings.colors||{};
  const matrix=adminSettings.colorMatrix||{};
  function hasAvailableColor(name){
    const matColors=matrix[name]||{};
    return Object.keys(colors).some(hex=>matColors[hex]!==false);
  }
  const firstAvailName=Object.entries(mats).find(([name,m])=>m.on!==false&&hasAvailableColor(name))?.[0];
  g.innerHTML=Object.entries(mats).map(([name,m])=>{
    const isOn=m.on!==false;
    const hasColor=hasAvailableColor(name);
    const available=isOn&&hasColor;
    const isSelected=name===firstAvailName;
    const cls=`mat-card${!available?' disabled':''}${isSelected?' on':''}`;
    const badge=!isOn?'ปิดรับ':!hasColor?'ไม่มีสี':'';
    if(!available){
      return `<div class="${cls}" style="opacity:.4;cursor:not-allowed"><div class="mn">${name}</div><div class="mp">฿${m.rate.toFixed(2)}/g</div>${badge?`<span class="out-badge">${badge}</span>`:''}</div>`;
    }
    return `<div class="${cls}" onclick="selMat(this,${m.rate},'${name}')"><div class="mn">${name}</div><div class="mp">฿${m.rate.toFixed(2)}/g</div></div>`;
  }).join('');
  if(firstAvailName) selMatData(mats[firstAvailName].rate,firstAvailName);
  else { S.mat=0; S.matName=''; }
}
function buildColorRow(){
  const colors=adminSettings.colors;
  const matrix=adminSettings.colorMatrix||{};
  const matColors=matrix[S.matName]||{};
  const r=document.getElementById('clr-row');

  // หา hex ของสีปัจจุบัน
  const curHex=Object.entries(colors).find(([h,c])=>c.name===S.color)?.[0];
  // ตรวจว่าสีปัจจุบันยังมีใน material ใหม่ไหม
  const curStillAvailable=curHex&&matColors[curHex]!==false;

  // ถ้าสีปัจจุบันไม่มีใน material ใหม่ → reset เป็นสีแรกที่ available
  // ถ้ากำลัง switch model อยู่ ไม่ต้อง reset S.color
  if(!_switching && !curStillAvailable){
    const firstAvail=Object.entries(colors).find(([h])=>matColors[h]!==false);
    if(firstAvail){
      S.color=firstAvail[1].name;
      applyColor(firstAvail[0]);
      document.getElementById('clr-preview').style.background=firstAvail[0];
      document.getElementById('clr-name').textContent=firstAvail[1].name;
    }
  }

  r.innerHTML=Object.entries(colors).map(([hex,c])=>{
    const available=matColors[hex]!==false;
    const isCurrent=c.name===S.color;
    const cls=`clr-sw${!available?' disabled':''}${isCurrent&&available?' on':''}`;
    return `<div class="${cls}" style="background:${hex};${!available?'opacity:.3':''}" data-hex="${hex}" data-name="${esc(c.name)}" onclick="selClr(this)" title="${esc(c.name)}${!available?' (ไม่มีสีนี้)':''}"></div>`;
  }).join('');
}
function selTech(t,el){
  if(t==='fdm'&&!adminSettings.fdmEnabled){alert('FDM ปิดรับงานชั่วคราว');return;}
  if(t==='sla'&&!adminSettings.slaEnabled){alert('SLA ปิดรับงานชั่วคราว');return;}
  S.tech=t;document.getElementById('tech-fdm').classList.toggle('on',t==='fdm');document.getElementById('tech-sla').classList.toggle('on',t==='sla');
  buildMaterialGrid();recalc();
}
function selMat(el,r,name){
  if(el.classList.contains('disabled')||el.dataset.disabled||!r||!name) return;
  document.querySelectorAll('.mat-card').forEach(c=>c.classList.remove('on'));
  el.classList.add('on');
  selMatData(r,name);
}
function selMatData(r,name){
  S.mat=r;S.matName=name;
  document.getElementById('mat-tag').textContent='฿'+r.toFixed(2)+'/g';
  document.getElementById('p-rate').textContent='฿'+r.toFixed(2);
  buildColorRow();triggerReslice();recalc();
  // บันทึกลง active model
  const m=models.find(m=>m.id===activeModelId);
  if(m){ if(!m.settings) m.settings={}; m.settings.mat=r; m.settings.matName=name; }
}
function selClr(el){
  if(el.classList.contains('disabled'))return;
  document.querySelectorAll('.clr-sw').forEach(s=>s.classList.remove('on'));el.classList.add('on');
  S.color=el.dataset.name;applyColor(el.dataset.hex);
  document.getElementById('clr-preview').style.background=el.dataset.hex;
  document.getElementById('clr-name').textContent=el.dataset.name;
  document.getElementById('color-picker-popup').classList.remove('on');
  // บันทึกสีลง active model ทันที
  const m=models.find(m=>m.id===activeModelId);
  if(m){ if(!m.settings) m.settings={}; m.settings.color=S.color; }
  renderModelsList();
}
function selLayer(el,val){document.querySelectorAll('.layer-card').forEach(c=>c.classList.remove('on'));el.classList.add('on');S.ql=val===0.08?2.0:val===0.16?1.0:0.65;S.layerVal=val;triggerReslice();recalc();}
function selInfill(el,pct){document.querySelectorAll('.infill-card').forEach(c=>c.classList.remove('on'));el.classList.add('on');S.infill=pct;triggerReslice();recalc();}
function selPat(el,name){document.querySelectorAll('.pat-card').forEach(c=>c.classList.remove('on'));el.classList.add('on');S.pattern=name;recalc();}
function chQty(d){S.qty=Math.max(1,Math.min(50,S.qty+d));document.getElementById('qty-n').textContent=S.qty;recalc();}
function chInfill(v){S.infill=parseInt(v);recalc();}

/* ============ MODELS LIST ============ */
function recalc(){
  try{
  const tRate=adminSettings.timeRate||40;
  let g,hrs;
  if(sliceResult){g=sliceResult.weight_g;hrs=sliceResult.print_time_hrs;}
  else{const vol=(S.x*S.y*S.z)/1000;const fill=0.15+(S.infill/100)*0.55;g=vol*fill*DENSITY*1.1*(S.tech==='sla'?0.6:1);hrs=g*0.1*S.ql*(S.tech==='sla'?0.5:1);}
  const matCost=g*S.mat,timeCost=hrs*tRate;
  const ship=parseInt(document.getElementById('o-ship')?.value||0);
  let sub=Math.round((matCost+timeCost)*S.qty);
  let discountAmt=0;
  if(activeCoupon){discountAmt=activeCoupon.type==='percent'?Math.round(sub*activeCoupon.val/100):Math.min(activeCoupon.val,sub);sub-=discountAmt;}
  const grand=sub+ship;

  // Update settings panel result (แสดงราคา per piece เสมอ)
  if(sliceResult){
    const activeM=models.find(m=>m.id===activeModelId);
    const perPiece=Math.round(matCost+timeCost); // ราคาต่อ 1 ชิ้น
    document.getElementById('print-result-wrap').style.display='block';
    document.getElementById('p-hrs').textContent=sliceResult.print_time_str;
    document.getElementById('p-weight').textContent=g.toFixed(1)+' (g)';
    document.getElementById('total-price-sp').textContent=perPiece;
    document.getElementById('bb-time').textContent='เวลาพิมพ์: '+sliceResult.print_time_str;
  } else {
    document.getElementById('print-result-wrap').style.display='none';
  }
  // Bottom bar price — ให้ recalcTotal จัดการเสมอ
  recalcTotal();
  document.getElementById('final-btn').textContent=grand;
  // hidden elements
  document.getElementById('p-grand').textContent=grand;
  document.getElementById('p-tech').textContent=S.tech==='fdm'?'FDM':'SLA';
  document.getElementById('p-mat-clr').textContent=S.matName+'/'+S.color;
  document.getElementById('p-pat-inf').textContent=S.infill+'%';
  document.getElementById('p-mat').textContent=Math.round(matCost);
  document.getElementById('p-time').textContent=Math.round(timeCost);
  document.getElementById('p-trate').textContent=tRate;
  document.getElementById('p-qty').textContent='× '+S.qty;
  document.getElementById('p-dim').textContent=S.x.toFixed(0)+'×'+S.y.toFixed(0)+'×'+S.z.toFixed(0);
  // modal summary — safe check เพราะ element อาจไม่มีใน DOM
  const _set=(id,val)=>{const el=document.getElementById(id);if(el)el.textContent=val;};
  _set('cs-tech',S.tech==='fdm'?'FDM':'SLA');
  _set('cs-mat',S.matName+' / '+S.color);
  _set('cs-pat',S.infill+'%');
  _set('cs-dim',S.x.toFixed(0)+'×'+S.y.toFixed(0)+'×'+S.z.toFixed(0)+' mm');
  _set('cs-qty',S.qty+' ชิ้น');
  _set('cs-total',sliceResult?grand:'—');
  const discRow=document.getElementById('cs-discount-row');
  if(discRow) discRow.style.display=discountAmt>0?'flex':'none';
  if(discountAmt>0) _set('cs-discount','-฿'+discountAmt);
  }catch(e){console.warn('[recalc error]',e);}
  renderModelsList();
}

/* ============ COUPON ============ */
async function applyCoupon(){
  const code=document.getElementById('coupon-input').value.trim().toUpperCase();
  const ok=document.getElementById('coupon-ok'),err=document.getElementById('coupon-err');
  ok.classList.remove('show');err.classList.remove('show');
  activeCoupon=null;
  if(!code){updateOrderTotal();return;}
  try{
    const found=await apiCall('POST','/coupons/validate',{code});
    activeCoupon=found;
    ok.textContent=`✓ ${found.code} — ${found.type==='percent'?`ลด ${found.val}%`:`ลด ฿${found.val}`}`;
    ok.classList.add('show');
  }catch(e){
    err.textContent=e.message||'ไม่พบรหัส Coupon นี้';err.classList.add('show');
  }
  updateOrderTotal();
}
function couponDiscount(sub){
  if(!activeCoupon) return 0;
  return activeCoupon.type==='percent'?Math.round(sub*activeCoupon.val/100):Math.min(activeCoupon.val,sub);
}

/* ============ ADDRESS ============ */
function renderAddrs(){const w=document.getElementById('addr-list-wrap');if(!addresses.length){w.innerHTML='';return;}w.innerHTML='<div class="addr-list">'+addresses.map((a,i)=>`<div class="addr-item${selectedAddrIdx===i?' on':''}" onclick="selAddr(${i})"><div class="addr-name">${esc(a.label)}</div><div class="addr-detail">${esc(String(a.addr||'').replace(/\n/g,' '))}</div><button class="addr-del" onclick="delAddr(event,${i})">×</button></div>`).join('')+'</div>';}
function selAddr(i){selectedAddrIdx=i;renderAddrs();document.getElementById('new-addr-form').style.display='none';document.getElementById('show-new-addr-btn').style.display='block';}
function delAddr(e,i){e.stopPropagation();addresses.splice(i,1);if(selectedAddrIdx===i)selectedAddrIdx=-1;else if(selectedAddrIdx>i)selectedAddrIdx--;localStorage.setItem('p3d_addrs',JSON.stringify(addresses));renderAddrs();}
function showNewAddr(){document.getElementById('new-addr-form').style.display='block';document.getElementById('show-new-addr-btn').style.display='none';}
function saveAddress(){const label=document.getElementById('addr-label').value.trim()||'บ้าน';const addr=document.getElementById('o-addr').value.trim();if(!addr){alert('กรุณากรอกที่อยู่');return;}addresses.push({label,addr});selectedAddrIdx=addresses.length-1;localStorage.setItem('p3d_addrs',JSON.stringify(addresses));document.getElementById('new-addr-form').style.display='none';document.getElementById('show-new-addr-btn').style.display='block';renderAddrs();}

/* ============ ORDER MODAL ============ */
function getTotalPrice(){
  // ราคารวมทุก model × qty — ใช้ทั้ง modal และ submit
  let total=0;
  models.forEach(m=>{const p=calcModelPrice(m);if(p) total+=p;});
  return total||parseInt(document.getElementById('p-grand').textContent)||0;
}

function updateOrderTotal(){
  const sub=getTotalPrice();
  const sel=document.getElementById('o-ship');
  const ship=parseInt(sel?.value||0);
  const discount=couponDiscount(sub);
  const grand=sub-discount+ship;
  const discRow=document.getElementById('cs-discount-row');
  if(discRow) discRow.style.display=discount>0?'flex':'none';
  const discEl=document.getElementById('cs-discount');
  if(discEl) discEl.textContent='-฿'+discount;
  const finalBtn=document.getElementById('final-btn');
  if(finalBtn) finalBtn.textContent=grand;
  const csTotalEl=document.getElementById('cs-total');
  if(csTotalEl) csTotalEl.textContent=grand;
  // แสดงราคาสินค้ารวมและค่าส่งแยก
  const subtotalEl=document.getElementById('cs-subtotal');
  const shipEl2=document.getElementById('cs-ship-display');
  if(subtotalEl) subtotalEl.textContent='฿'+sub;
  if(shipEl2) shipEl2.textContent=ship>0?'฿'+ship:'ฟรี';
  // render รายละเอียดแต่ละชิ้น
  const listEl=document.getElementById('cs-items-list');
  if(listEl){
    const tRate=adminSettings.timeRate||40;
    listEl.innerHTML=models.map(m=>{
      const ms=m.settings||{};
      const matRate=ms.mat||S.mat;
      const price=m.sliceResult?Math.round(m.sliceResult.weight_g*matRate+m.sliceResult.print_time_hrs*tRate)*m.qty:calcModelPrice(m)||'—';
      return `<div style="background:var(--surface);border-radius:8px;padding:8px 10px;margin-bottom:6px;font-size:12px">
        <div style="font-weight:700;color:var(--text);margin-bottom:4px;display:flex;justify-content:space-between">
          <span><i class="ic ic-file" aria-hidden="true"></i> ${esc(m.name)}</span>
          <span style="color:var(--orange)">฿${price}</span>
        </div>
        <div style="color:var(--muted);display:grid;grid-template-columns:1fr 1fr;gap:1px 12px">
          <div>วัสดุ: <span style="color:var(--text)">${esc(ms.matName||S.matName)}</span></div>
          <div>สี: <span style="color:var(--text)">${esc(ms.color||S.color)}</span></div>
          <div>Infill: <span style="color:var(--text)">${ms.infill||S.infill}%</span></div>
          <div>Layer: <span style="color:var(--text)">${ms.layerVal||S.layerVal}mm</span></div>
          <div>ขนาด: <span style="color:var(--text)">${esc(m.size||'—')}</span></div>
          <div>จำนวน: <span style="color:var(--text)">${m.qty} ชิ้น</span></div>
        </div>
      </div>`;
    }).join('');
  }
  return grand;
}
function openOrderModal(){
  // ตรวจว่าทุก model ประเมินราคาแล้วหรือยัง
  const notSliced=models.filter(m=>!m.sliceResult);
  if(notSliced.length>0){
    alert(`⚠ ยังมี ${notSliced.length} โมเดลที่ยังไม่ได้ประเมินราคา:\n${notSliced.map(m=>'• '+m.name).join('\n')}\n\nกรุณาเลือกแต่ละโมเดลแล้วกด Estimated ก่อน`);
    return;
  }
  if(!currentUser){ requireLogin('เข้าสู่ระบบด้วย Google เพื่อสั่งพิมพ์ — โมเดลและราคาที่คำนวณไว้ยังอยู่ครบ', openOrderModal); return; }
  document.getElementById('order-modal').classList.add('on');
  document.getElementById('order-modal-body').style.display='block';
  window._modalOpener=document.activeElement;
  document.getElementById('order-modal').setAttribute('role','dialog'); document.getElementById('order-modal').setAttribute('aria-modal','true');
  setTimeout(()=>document.querySelector('#order-modal .modal-close')?.focus(),50);
  document.getElementById('order-success').style.display='none';
  renderAddrs();
  updateOrderTotal();
  const summaryEl=document.getElementById('cs-mat');
  if(summaryEl){
    if(models.length>1) summaryEl.textContent=`${models.length} ชิ้น / ${S.matName}`;
    else summaryEl.textContent=`${S.matName} / ${S.color}`;
  }
  const totalQty=models.reduce((s,m)=>s+m.qty,0)||S.qty;
  const qtyEl=document.getElementById('cs-qty');
  if(qtyEl) qtyEl.textContent=totalQty;
}
function closeOrderModal(){document.getElementById('order-modal').classList.remove('on');
  // คืนโฟกัสไปที่ปุ่มที่เปิด modal
  if(window._modalOpener&&document.contains(window._modalOpener)) window._modalOpener.focus(); window._modalOpener=null;}
// modal: Esc ปิด, Tab วนอยู่ใน modal
document.addEventListener('keydown',e=>{
  const mb=document.getElementById('order-modal'); if(!mb||!mb.classList.contains('on')) return;
  if(e.key==='Escape'){ e.preventDefault(); closeOrderModal(); return; }
  if(e.key==='Tab'){
    const f=[...mb.querySelectorAll('button,[href],input,select,textarea,[tabindex]:not([tabindex="-1"])')].filter(x=>!x.disabled&&x.offsetParent!==null);
    if(!f.length) return; const first=f[0], last=f[f.length-1];
    if(e.shiftKey&&document.activeElement===first){e.preventDefault();last.focus();}
    else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus();}
  }
});
async function submitOrder(){
  if(!currentUser){alert('กรุณาเข้าสู่ระบบก่อนสั่งซื้อ');gotoLogin();return;}
  const n=document.getElementById('o-name').value.trim(),p=document.getElementById('o-phone').value.trim().replace(/\D/g,'');
  const em=currentUser?.email||'';
  const addr=selectedAddrIdx>=0?addresses[selectedAddrIdx]?.addr:document.getElementById('o-addr')?.value.trim()||'';
  if(!n||!p||!addr){alert('กรุณากรอกชื่อ เบอร์โทร และที่อยู่จัดส่ง');return;}
  if(!/^[0-9]{10}$/.test(p)){alert('กรุณากรอกเบอร์โทรให้ครบ 10 หลัก');return;}
  const grand=updateOrderTotal();
  const note=[document.getElementById('tech-note')?.value.trim(),document.getElementById('o-note2')?.value.trim()].filter(Boolean).join(' | ');
  const fileList=models.length>1?models.map(m=>m.name).join(', '):(currentFile?.name||'(ไม่มีไฟล์)');
  const fileUrls=models.map(m=>({name:m.name,url:m.fileUrl||null}));
  const totalQty=models.reduce((s,m)=>s+m.qty,0)||S.qty;
  const perFileDetails=models.map(m=>({
    name:m.name, url:m.fileUrl||null, qty:m.qty,
    tech:(m.settings?.tech==='fdm'?'FDM':'SLA')||(S.tech==='fdm'?'FDM':'SLA'),
    material:m.settings?.matName||S.matName, color:m.settings?.color||S.color,
    infill:m.settings?.infill||S.infill, layer:(m.settings?.layerVal||S.layerVal)+'mm',
    price:calcModelPrice(m)||0, sliceToken:m.sliceResult?.slice_token||null, size:m.id===activeModelId?`${S.x.toFixed(1)}×${S.y.toFixed(1)}×${S.z.toFixed(1)}`:m.size||'—',
  }));
  const shipEl=document.getElementById('o-ship');
  const ship=parseInt(shipEl?.value||0);
  const shippingMethod='ไปรษณีย์ไทย'; // จัดส่งทางไปรษณีย์อย่างเดียว (Grab ตกลงกันทาง LINE)
  // เก็บ orderData ไว้ใน window เพื่อใช้ตอน submitSlip
  window._pendingOrderData={orderId:'ORD-'+Date.now(),files:fileList,fileUrls,perFileDetails,
    tech:S.tech==='fdm'?'FDM':'SLA',material:S.matName,color:S.color,
    size:S.x.toFixed(0)+'×'+S.y.toFixed(0)+'×'+S.z.toFixed(0),
    qty:totalQty,price:grand,shipping:ship,shippingMethod,
    infill:S.infill,layer:S.layerVal+'mm',note,
    coupon:activeCoupon?.code||null,status:'pending',name:n,phone:p,addr};
  // แสดงหน้าชำระเงิน (ยังไม่บันทึก order)
  document.getElementById('order-modal-body').style.display='none';
  document.getElementById('order-success').style.display='block';
  document.getElementById('qr-amount').textContent=grand;
  document.getElementById('bank-amount').textContent=grand;
  const paymentMethod=document.getElementById('o-payment')?.value||'promptpay';
  updatePaymentDisplay();
  if(paymentMethod==='promptpay') generatePromptPayQR(grand);
  clearSlip();
}

function updatePaymentDisplay(){
  const method=document.getElementById('o-payment')?.value||'promptpay';
  document.getElementById('payment-bank-info').style.display=method==='bank'?'block':'none';
  document.getElementById('payment-promptpay-info').style.display=method==='promptpay'?'block':'none';
}

function generatePromptPayQR(amount){
  const phone='0876183448'.replace(/\D/g,'');
  const phoneFormatted='0066'+phone.slice(1);
  function fmtTLV(tag,val){return tag+String(val.length).padStart(2,'0')+val;}
  function crc16(str){let c=0xFFFF;for(let i=0;i<str.length;i++){c^=str.charCodeAt(i)<<8;for(let j=0;j<8;j++)c=c&0x8000?(c<<1)^0x1021:(c<<1);}return(c&0xFFFF).toString(16).toUpperCase().padStart(4,'0');}
  const merchantAccount=fmtTLV('00','A000000677010111')+fmtTLV('01',phoneFormatted);
  const amtStr=parseFloat(amount).toFixed(2);
  const payload=fmtTLV('00','01')+fmtTLV('01','12')+fmtTLV('29',merchantAccount)+'5303764'+fmtTLV('54',amtStr)+'5802TH'+'6304';
  const finalPayload=payload+crc16(payload);

  // โหลด qrcode-generator (pure JS, ไม่ต้องการ DOM API พิเศษ)
  function loadAndRender(){
    if(window._qrgen){renderQR(window._qrgen,finalPayload);return;}
    const s=document.createElement('script');
    s.src='vendor/qrcode.js';
    s.onload=()=>{window._qrgen=true;renderQR(true,finalPayload);};
    s.onerror=()=>renderQRFallback(finalPayload);
    document.head.appendChild(s);
  }

  function renderQR(_,data){
    try{
      const qr=qrcode(0,'M');
      qr.addData(data);qr.make();
      const canvas=document.getElementById('promptpay-qr');
      if(!canvas) return;
      const size=180,mod=qr.getModuleCount(),cell=Math.floor(size/mod);
      canvas.width=canvas.height=mod*cell;
      const ctx=canvas.getContext('2d');
      ctx.fillStyle='#ffffff';ctx.fillRect(0,0,canvas.width,canvas.height);
      ctx.fillStyle='#000000';
      for(let r=0;r<mod;r++)for(let c=0;c<mod;c++)
        if(qr.isDark(r,c))ctx.fillRect(c*cell,r*cell,cell,cell);
    }catch(e){renderQRFallback(data);}
  }

  function renderQRFallback(data){
    // วาด QR แบบ manual ด้วย canvas โดยไม่ต้องใช้ library
    const canvas=document.getElementById('promptpay-qr');
    if(!canvas) return;
    const ctx=canvas.getContext('2d');
    ctx.fillStyle='#fff';ctx.fillRect(0,0,180,180);
    ctx.fillStyle='#333';ctx.font='11px sans-serif';ctx.textAlign='center';
    ctx.fillText('ไม่สามารถโหลด QR ได้',90,80);
    ctx.fillText('กรุณาโอนตามข้อมูลด้านล่าง',90,100);
  }

  loadAndRender();
}
let _slipFile=null;
function previewSlip(file){
  if(!file) return; _slipFile=file;
  const reader=new FileReader();
  reader.onload=e=>{
    document.getElementById('slip-preview-img').src=e.target.result;
    document.getElementById('slip-preview-wrap').style.display='block';
    document.getElementById('slip-drop-zone').style.display='none';
    const btn=document.getElementById('slip-submit-btn');
    btn.disabled=false; btn.style.opacity='1';
  };
  reader.readAsDataURL(file);
}
function handleSlipDrop(e){
  e.preventDefault();
  document.getElementById('slip-drop-zone').style.borderColor='var(--border)';
  const file=e.dataTransfer.files[0];
  if(file&&file.type.startsWith('image/')) previewSlip(file);
}
function clearSlip(){
  _slipFile=null;
  document.getElementById('slip-preview-wrap').style.display='none';
  document.getElementById('slip-drop-zone').style.display='block';
  document.getElementById('slip-file-input').value='';
  const btn=document.getElementById('slip-submit-btn');
  btn.disabled=true; btn.style.opacity='0.5';
  document.getElementById('slip-status').textContent='';
}
async function submitSlip(){
  if(!_slipFile){alert('กรุณาเลือกสลิปก่อน');return;}
  const btn=document.getElementById('slip-submit-btn');
  const status=document.getElementById('slip-status');
  btn.disabled=true; btn.textContent='กำลังส่ง...';
  try{
    // 1. อัปโหลดสลิปขึ้น Cloudinary ก่อน
    const fd=new FormData();
    fd.append('file',_slipFile);
    fd.append('orderId',window._pendingOrderData?.orderId||'');
    const token=localStorage.getItem('p3d_token');
    const res=await fetch(API+'/upload-slip-only',{method:'POST',headers:token?{Authorization:'Bearer '+token}:{},body:fd});
    const contentType=res.headers.get('content-type')||'';
    if(!contentType.includes('application/json')){
      throw new Error('Server ยังไม่รองรับ endpoint นี้ — กรุณา deploy server.js ใหม่ก่อน');
    }
    const data=await res.json();
    if(!res.ok) throw new Error(data.error||'Upload failed');
    // 2. รอไฟล์โมเดลอัปโหลดเสร็จ แล้วบันทึก order พร้อม slipUrl
    await waitForUploads(status);
    window._pendingOrderData.fileUrls=models.map(m=>({name:m.name,url:m.fileUrl||null}));
    (window._pendingOrderData.perFileDetails||[]).forEach((f,i)=>{ if(models[i]) f.url=models[i].fileUrl||null; });
    const orderData={...window._pendingOrderData, slipUrl:data.url, slipUploadedAt:new Date().toISOString()};
    await apiCall('POST','/orders',orderData);
    orders.unshift({id:orderData.orderId,date:new Date().toLocaleDateString('th-TH'),...orderData,statusIdx:0});
    const myKey='p3d_orders_'+(currentUser?.id||'guest');
    localStorage.setItem(myKey,JSON.stringify(orders));
    status.innerHTML='<span style="color:var(--green)">✓ ส่งสลิปและบันทึก order สำเร็จ! Admin จะยืนยันภายใน 1-2 ชั่วโมง</span>';
    btn.textContent='ส่งแล้ว ✓'; btn.style.background='#22c55e';
    window._pendingOrderData=null;
    activeCoupon=null;
  }catch(e){
    status.innerHTML=`<div style="color:var(--red);font-size:12px">⚠ ${esc(e.message)}</div>`;
    btn.disabled=false; btn.textContent='ส่งหลักฐานการชำระเงิน'; btn.style.opacity='1';
  }
}

async function saveQuote(){
  if(!models.some(m=>m.sliceResult)){alert('กรุณากด “คำนวณราคา” ก่อน');return;}
  if(!currentUser){ requireLogin('เข้าสู่ระบบเพื่อบันทึกใบเสนอราคา', saveQuote); return; }
  const fileList=models.length>1?models.map(m=>m.name).join(', '):(currentFile?.name||'—');
  const totalQty=models.reduce((s,m)=>s+m.qty,0)||S.qty;
  const q={quoteId:'QUO-'+Date.now(),files:fileList,tech:S.tech==='fdm'?'FDM':'SLA',material:S.matName,size:S.x.toFixed(0)+'×'+S.y.toFixed(0)+'×'+S.z.toFixed(0),qty:totalQty,price:getTotalPrice(),status:'draft'};
  try{
    await apiCall('POST','/quotes',q);
  }catch(e){
    // server ไม่พร้อม → เก็บไว้ในเครื่องก่อน
    quotes.unshift({...q,id:q.quoteId,file:q.files,mat:q.material,date:new Date().toLocaleDateString('th-TH')});
    localStorage.setItem('p3d_quotes',JSON.stringify(quotes));
  }
  alert('✓ บันทึกใบเสนอราคาแล้ว ดูได้ที่เมนู "ใบเสนอราคา"');
}

/* ============ HISTORY ============ */
const STATUS_LABEL={pending:'รอยืนยัน',confirmed:'ยืนยันแล้ว',printing:'กำลังพิมพ์',qc:'QC',shipped:'จัดส่งแล้ว',done:'รับแล้ว'};
const STATUS_STEPS=['pending','confirmed','printing','qc','shipped','done'];
const STATUS_ICONS={pending:'<i class="ic ic-clipboard" aria-hidden="true"></i>',confirmed:'<i class="ic ic-check" aria-hidden="true"></i>',printing:'<i class="ic ic-printer" aria-hidden="true"></i>',qc:'<i class="ic ic-search" aria-hidden="true"></i>',shipped:'<i class="ic ic-truck" aria-hidden="true"></i>',done:'<i class="ic ic-star" aria-hidden="true"></i>'};
function filterOrders(f,el){orderFilter=f;document.querySelectorAll('.hf-tab').forEach(t=>t.classList.remove('on'));el.classList.add('on');renderOrders();}
async function renderOrders(){
  const el=document.getElementById('orders-table');
  el.innerHTML='<div class="empty-state">กำลังโหลด...</div>';
  try{
    const data=await apiCall('GET','/orders');
    if(!Array.isArray(data)){
      el.innerHTML=`<div class="empty-state" style="color:var(--red)">⚠ API ส่งข้อมูลผิดรูปแบบ: ${esc(JSON.stringify(data).slice(0,200))}</div>`;
      return;
    }
    orders=data.map(o=>({...o,id:o.orderId||o._id,file:o.files||o.file,mat:o.material||o.mat,date:o.date||new Date(o.createdAt).toLocaleDateString('th-TH'),statusIdx:Math.max(0,STATUS_STEPS.indexOf(o.status))}));
    // sync เฉพาะของ user นี้ลง localStorage
    const myKey='p3d_orders_'+(currentUser?.id||'guest');
    localStorage.setItem(myKey, JSON.stringify(orders));
  }catch(e){
    console.error('[renderOrders error]', e);
    // fallback: โหลดเฉพาะ order ของ user นี้จาก localStorage
    const myKey='p3d_orders_'+(currentUser?.id||'guest');
    const saved=localStorage.getItem(myKey);
    if(saved) try{ orders=JSON.parse(saved); }catch(_){ orders=[]; }
    else orders=[];
    if(!orders.length){
      el.innerHTML=`<div class="empty-state" style="color:var(--red)">⚠ โหลดไม่สำเร็จ: ${esc(e.message)}</div>`;
      return;
    }
  }
  const filtered=orderFilter==='all'?orders:orders.filter(o=>STATUS_STEPS[o.statusIdx]===orderFilter);
  if(!filtered.length){el.innerHTML='<div class="empty-state"><div style="font-size:40px;opacity:.3"><i class="ic ic-package" aria-hidden="true"></i></div><div>ยังไม่มีคำสั่งซื้อ</div></div>';return;}
  el.innerHTML=`<table class="hist-table"><thead><tr>
    <th>เลขที่</th><th>วันที่</th><th>ไฟล์</th><th>วัสดุ</th><th>ขนาด</th><th>ราคา</th><th>สถานะ</th>
  </tr></thead><tbody>${filtered.map((o,i)=>{
    const si=o.statusIdx||0;
    // timeline
    const timeline=STATUS_STEPS.map((s,idx)=>`
      <div style="display:flex;align-items:flex-start;gap:10px;margin-bottom:6px">
        <div style="width:28px;height:28px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:13px;flex-shrink:0;
          background:${idx<si?'#22c55e':idx===si?'var(--orange)':'var(--surface)'};
          border:2px solid ${idx<si?'#22c55e':idx===si?'var(--orange)':'var(--border)'}">
          ${idx<si?'✓':STATUS_ICONS[s]}
        </div>
        <div style="padding-top:3px">
          <div style="font-size:12px;font-weight:${idx===si?'700':'400'};color:${idx<=si?'var(--text)':'var(--muted)'}">
            ${STATUS_LABEL[s]}
          </div>
          ${o.timestamps?.[s]?`<div style="font-size:12px;color:var(--muted)">${esc(o.timestamps[s])}</div>`:''}
        </div>
      </div>`).join('');
    // per-file details
    const fileDetails=(o.perFileDetails&&o.perFileDetails.length>0)?o.perFileDetails.map(f=>`
      <div style="background:var(--surface);border-radius:8px;padding:10px 12px;margin-bottom:6px;border:1px solid var(--border)">
        <div style="font-weight:700;color:var(--orange);margin-bottom:6px"><i class="ic ic-file" aria-hidden="true"></i> ${esc(f.name)} <span style="color:var(--text);font-weight:400">× ${esc(f.qty)} ชิ้น</span></div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:2px 16px;font-size:12px;color:var(--muted)">
          <div>เทค: <span style="color:var(--text)">${esc(f.tech||'—')}</span></div>
          <div>วัสดุ: <span style="color:var(--text)">${esc(f.material||'—')}</span></div>
          <div>สี: <span style="color:var(--text)">${esc(f.color||'—')}</span></div>
          <div>Infill: <span style="color:var(--text)">${esc(f.infill||'—')}%</span></div>
          <div>Layer: <span style="color:var(--text)">${esc(f.layer||'—')}</span></div>
          <div>ขนาด: <span style="color:var(--text)">${esc(f.size||'—')}</span></div>
          <div>ราคา: <span style="color:var(--orange);font-weight:600">฿${esc(f.price||'—')}</span></div>
        </div>
      </div>`).join(''):
      `<div style="font-size:13px;color:var(--muted)">ไฟล์: ${esc(o.file||'—')} | วัสดุ: ${esc(o.tech||'—')}/${esc(o.mat||'—')} | ขนาด: ${esc(o.size||'—')}</div>`;
    return `
    <tr style="cursor:pointer" onclick="toggleUserOrderDetail('uod-${i}')">
      <td style="font-family:var(--mono);font-size:12px">${esc(o.id)}</td>
      <td>${esc(o.date)}</td>
      <td style="max-width:120px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(o.file||'—')}</td>
      <td>${esc(o.tech||'—')}/${esc(o.mat||'—')}</td>
      <td style="font-family:var(--mono);font-size:12px">${esc(o.size||'—')}</td>
      <td style="color:var(--orange);font-weight:600">฿${esc(o.price)}</td>
      <td><span class="badge ${STATUS_STEPS[si]||'pending'}">${STATUS_LABEL[STATUS_STEPS[si]]||'รอดำเนินการ'}</span></td>
    </tr>
    <tr id="uod-${i}" style="display:none">
      <td colspan="7" style="background:var(--card);padding:16px;border-bottom:1px solid var(--border)">
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:20px">
          <div>
            <div style="font-weight:700;margin-bottom:10px;color:var(--orange)"><i class="ic ic-package" aria-hidden="true"></i> รายละเอียดงาน</div>
            ${fileDetails}
            <div style="margin-top:8px;font-size:12px;color:var(--muted)">
              ${o.note?`<div>หมายเหตุ: <span style="color:var(--text)">${esc(o.note)}</span></div>`:''}
              ${o.coupon?`<div>Coupon: <span style="color:#22c55e">${esc(o.coupon)}</span>${o.discount?` (-฿${esc(o.discount)})`:''}</div>`:''}
              <div>วิธีส่ง: <span style="color:var(--text)">${esc(o.shippingMethod||'—')}</span>${o.shipping>0?` <span style="color:var(--orange)">(+฿${esc(o.shipping)})</span>`:''}</div>
              <div style="margin-top:4px;font-size:14px;font-weight:700;color:var(--text)">รวมทั้งหมด: <span style="color:var(--orange)">฿${esc(o.price)}</span></div>
              ${o.trackingNumber?`
                <div style="margin-top:10px;padding:10px 12px;background:var(--surface);border-radius:8px;border:1px solid var(--green)">
                  <div style="font-size:12px;color:var(--muted);margin-bottom:4px"><i class="ic ic-truck" aria-hidden="true"></i> เลขพัสดุ</div>
                  <div style="font-size:16px;font-weight:700;font-family:var(--mono);color:var(--green);letter-spacing:1px">${esc(o.trackingNumber)}</div>
                  <div style="font-size:12px;color:var(--muted);margin-top:4px">นำเลขนี้ไปตรวจสอบสถานะพัสดุได้เลยครับ</div>
                </div>
              `:''}
            </div>
          </div>
          <div>
            <div style="font-weight:700;margin-bottom:10px;color:var(--orange)"><i class="ic ic-activity" aria-hidden="true"></i> สถานะ order</div>
            ${timeline}
          </div>
        </div>
      </td>
    </tr>`;
  }).join('')}</tbody></table>`;
}
async function saveTracking(mongoId){
  const input=document.getElementById('tracking-'+mongoId);
  if(!input) return;
  const trackingNumber=input.value.trim();
  try{
    await apiCall('PUT',`/admin/orders/${mongoId}/tracking`,{trackingNumber});
    renderAdminOrders();
  }catch(e){ alert('บันทึกไม่สำเร็จ: '+e.message); }
}

function toggleUserOrderDetail(id){
  const el=document.getElementById(id);
  if(el) el.style.display=el.style.display==='none'?'table-row':'none';
}
async function renderQuotes(){
  const el=document.getElementById('quotes-table');
  el.innerHTML='<div class="empty-state">กำลังโหลด...</div>';
  try{
    const data=await apiCall('GET','/quotes');
    quotes=data.map(q=>({...q,id:q.quoteId||q._id,file:q.files||q.file,mat:q.material||q.mat,date:q.date||new Date(q.createdAt).toLocaleDateString('th-TH')}));
  }catch(e){
    // API ไม่พร้อม — ใช้ข้อมูลจาก localStorage แทน ห้ามล้างทิ้ง
    const saved=localStorage.getItem('p3d_quotes');
    if(saved) try{ quotes=JSON.parse(saved); }catch(_){}
  }
  if(!quotes.length){el.innerHTML='<div class="empty-state"><div style="font-size:40px;opacity:.3"><i class="ic ic-clipboard" aria-hidden="true"></i></div><div>ยังไม่มีใบเสนอราคา</div></div>';return;}
  el.innerHTML=`<table class="hist-table"><thead><tr><th>เลขที่</th><th>วันที่</th><th>ไฟล์</th><th>วัสดุ</th><th>ขนาด</th><th>จำนวน</th><th>ราคา</th><th>สถานะ</th></tr></thead><tbody>${quotes.map(q=>`<tr>
    <td style="font-family:var(--mono);font-size:12px">${esc(q.id)}</td>
    <td>${esc(q.date)}</td>
    <td style="max-width:120px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(q.file||'—')}</td>
    <td>${esc(q.tech||'—')}/${esc(q.mat||'—')}</td>
    <td style="font-family:var(--mono);font-size:12px">${esc(q.size||'—')}</td>
    <td>${esc(q.qty||1)}</td>
    <td style="color:var(--orange);font-weight:600">฿${esc(q.price)}</td>
    <td><span class="badge ${q.status==='confirmed'?'confirmed':'draft'}">${q.status==='confirmed'?'ยืนยันแล้ว':'แบบร่าง'}</span></td>
  </tr>`).join('')}</tbody></table>`;
}
function showOrderDetail(id){const o=orders.find(x=>x.id===id);if(!o)return;document.getElementById('detail-id').textContent=o.id;document.getElementById('detail-info').innerHTML=`<div><b>ไฟล์:</b> ${esc(o.file)}</div><div><b>Technology:</b> ${esc(o.tech)}/${esc(o.mat)}/${esc(o.color)}</div><div><b>ขนาด:</b> ${esc(o.size)} mm</div><div><b>Infill:</b> ${esc(o.infill)}%</div><div><b>Layer:</b> ${esc(o.layer)}</div><div><b>จำนวน:</b> ${esc(o.qty)} ชิ้น</div><div><b>ราคา:</b> ฿${esc(o.price)}</div><div><b>ชื่อ:</b> ${esc(o.name)}</div><div><b>โทร:</b> ${esc(o.phone)}</div><div><b>ที่อยู่:</b> ${esc(o.addr)}</div>${o.note?`<div><b>หมายเหตุ:</b> ${esc(o.note)}</div>`:''}`;const si=o.statusIdx||0;document.getElementById('detail-timeline').innerHTML=STATUS_STEPS.map((s,i)=>`<div class="tl-step"><div class="tl-dot ${i<si?'done':i===si?'current':''}">${STATUS_ICONS[s]}</div><div class="tl-content"><div class="tl-title">${STATUS_LABEL[s]}</div><div class="tl-date">${o.timestamps?.[s]||''}</div></div></div>`).join('');document.getElementById('order-detail').style.display='block';document.getElementById('order-detail').scrollIntoView({behavior:'smooth'});}

/* ============ ADMIN ============ */
function switchAdmin(sec,el){document.querySelectorAll('.admin-section').forEach(s=>s.classList.remove('on'));document.getElementById('adm-'+sec).classList.add('on');document.querySelectorAll('.admin-nav-item').forEach(i=>i.classList.remove('on'));el.classList.add('on');}
function renderAdminDashboard(){document.getElementById('adm-total-orders').textContent=orders.length;document.getElementById('adm-pending').textContent=orders.filter(o=>o.statusIdx===0).length;document.getElementById('adm-revenue').textContent='฿'+orders.reduce((s,o)=>s+(Number(o.price)||0),0).toLocaleString();document.getElementById('adm-coupons-used').textContent=coupons.reduce((s,c)=>s+(c.used||0),0);const el=document.getElementById('adm-recent-orders');if(!orders.length){el.innerHTML='<p style="color:var(--muted);padding:1rem">ยังไม่มีออเดอร์</p>';return;}el.innerHTML=`<table class="hist-table"><thead><tr><th>เลขที่</th><th>วันที่</th><th>ลูกค้า</th><th>ราคา</th><th>สถานะ</th></tr></thead><tbody>${orders.slice(0,5).map(o=>`<tr><td style="font-family:var(--mono);font-size:12px">${esc(o.id)}</td><td>${esc(o.date)}</td><td>${esc(o.name)}</td><td style="color:var(--orange);font-weight:600">฿${esc(o.price)}</td><td><span class="badge ${STATUS_STEPS[o.statusIdx]}">${STATUS_LABEL[STATUS_STEPS[o.statusIdx]]}</span></td></tr>`).join('')}</tbody></table>`;}
// แสดงผลตรวจราคาจาก server: ✓ ตรง / ⚠ ไม่ตรง / ? ตรวจไม่ได้ (order เก่า)
function priceFlag(o,long){
  if(o.priceVerified===true) return long?' <span style="color:var(--green);font-size:12px">✓ ราคาตรวจสอบแล้ว</span>':' <span title="ราคาตรวจสอบแล้ว" style="color:var(--green);font-size:12px">✓</span>';
  if(o.expectedPrice!=null) return ` <span title="ระบบคำนวณได้ ฿${esc(o.expectedPrice)}" style="color:var(--red);font-size:${long?12:11}px;font-weight:700">⚠ ${long?'ราคาไม่ตรง — ระบบคำนวณได้ ':''}฿${esc(o.expectedPrice)}</span>`;
  if(o.priceVerified===false) return ` <span title="ตรวจราคาอัตโนมัติไม่ได้ กรุณาเช็คเอง" style="color:#fbbf24;font-size:12px">?</span>`;
  return '';
}
function renderAdminOrders(){
  const el=document.getElementById('adm-orders-table');
  el.innerHTML='<div class="empty-state">กำลังโหลด...</div>';
  apiCall('GET','/admin/orders').then(data=>{
    // /admin/orders populate userId → { name, email, phone }
    const adminOrders=data.map(o=>({
      ...o,
      id: o.orderId||o._id,
      file: o.files||o.file,
      mat: o.material||o.mat,
      // ถ้า userId เป็น object (populated) ดึงชื่อจากนั้น
      name: o.name||(o.userId?.name)||'—',
      phone: o.phone||(o.userId?.phone)||(o.userId?.email)||'—',
      date: o.date||new Date(o.createdAt).toLocaleDateString('th-TH',{day:'numeric',month:'short',year:'numeric'})+' '+new Date(o.createdAt).toLocaleTimeString('th-TH',{hour:'2-digit',minute:'2-digit'}),
      statusIdx: Math.max(0,STATUS_STEPS.indexOf(o.status))
    }));
    const dbg=`<div style="font-size:12px;color:var(--muted);margin-bottom:8px;padding:6px 10px;background:var(--surface);border-radius:6px;font-family:var(--mono)"><i class="ic ic-chart" aria-hidden="true"></i> ออเดอร์ทั้งหมด: ${adminOrders.length} รายการ</div>`;
    if(!adminOrders.length){el.innerHTML=dbg+'<div class="empty-state"><i class="ic ic-package" aria-hidden="true"></i> ยังไม่มีออเดอร์</div>';return;}
    el.innerHTML=dbg+`<table class="hist-table"><thead><tr>
      <th>เลขที่</th><th>ลูกค้า</th><th>ไฟล์/งาน</th><th>ราคา</th><th>สถานะ</th><th>อัปเดต</th>
    </tr></thead><tbody>${adminOrders.map((o,i)=>`
      <tr style="cursor:pointer" onclick="toggleOrderDetail('od-${i}')">
        <td style="font-family:var(--mono);font-size:12px">${esc(o.id||o.orderId)}</td>
        <td>
          <div style="font-weight:600">${esc(o.name)}</div>
          <div style="font-size:12px;color:var(--muted)">${esc(o.phone)}</div>
          <div style="font-size:12px;color:var(--muted)">${esc((o.userId?.email)||o.email||'')}</div>
        </td>
        <td style="font-size:12px;color:var(--muted);max-width:160px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(o.files||o.file||'—')}</td>
        <td style="color:var(--orange);font-weight:600">฿${esc(o.price)}${priceFlag(o)}</td>
        <td><span class="badge ${STATUS_STEPS[o.statusIdx]}">${STATUS_LABEL[STATUS_STEPS[o.statusIdx]]}</span>${o.slipUrl?'<span style="margin-left:6px;font-size:12px;color:#22c55e"><i class="ic ic-receipt" aria-hidden="true"></i></span>':o.status==='pending'?'<span style="margin-left:6px;font-size:12px;color:var(--muted)"><i class="ic ic-hourglass" aria-hidden="true"></i></span>':''}</td>
        <td>${o.statusIdx<STATUS_STEPS.length-1
          ?`<button class="order-action-btn" onclick="event.stopPropagation();advanceAdminOrder('${esc(o._id)}',${o.statusIdx},this)">→ ${STATUS_LABEL[STATUS_STEPS[o.statusIdx+1]]}</button>`
          :'<span style="color:var(--green);font-size:12px">เสร็จสิ้น</span>'}
          <button class="order-del-btn" title="ย้ายไปถังขยะ" aria-label="ลบออเดอร์" onclick="event.stopPropagation();trashOrder('${esc(o._id)}','${esc(o.id||o.orderId)}',this)"><i class="ic ic-trash" aria-hidden="true"></i></button></td>
      </tr>
      <tr id="od-${i}" style="display:none">
        <td colspan="6" style="background:var(--card);padding:16px;border-bottom:1px solid var(--border)">
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:16px;font-size:13px">
            <div>
              <div style="font-weight:700;margin-bottom:8px;color:var(--orange)"><i class="ic ic-package" aria-hidden="true"></i> รายละเอียดงาน</div>
              <div style="display:flex;flex-direction:column;gap:4px;color:var(--muted)">
                <div>ไฟล์: <span style="color:var(--text)">${esc(o.files||o.file||'—')}</span></div>
                ${(o.perFileDetails&&o.perFileDetails.length>1)?`
                  <div style="margin-top:8px;font-weight:600;color:var(--text)">รายละเอียดแต่ละไฟล์:</div>
                  ${o.perFileDetails.map(f=>`
                    <div style="margin-top:6px;padding:8px;background:var(--surface);border-radius:6px;border:1px solid var(--border)">
                      <div style="font-weight:600;color:var(--orange);margin-bottom:4px"><i class="ic ic-file" aria-hidden="true"></i> ${esc(f.name)}</div>
                      <div style="display:grid;grid-template-columns:1fr 1fr;gap:2px 12px;font-size:12px">
                        <div>เทค: <span style="color:var(--text)">${esc(f.tech)}</span></div>
                        <div>จำนวน: <span style="color:var(--text)">${esc(f.qty)} ชิ้น</span></div>
                        <div>วัสดุ: <span style="color:var(--text)">${esc(f.material)}</span></div>
                        <div>สี: <span style="color:var(--text)">${esc(f.color)}</span></div>
                        <div>Infill: <span style="color:var(--text)">${esc(f.infill)}%</span></div>
                        <div>Layer: <span style="color:var(--text)">${esc(f.layer)}</span></div>
                        <div>ขนาด: <span style="color:var(--text)">${esc(f.size)}</span></div>
                        <div>ราคา: <span style="color:var(--orange);font-weight:600">฿${esc(f.price)}</span></div>
                      </div>
                      ${safeUrl(f.url)?`<a href="${safeUrl(f.url)}" target="_blank" rel="noopener" download="${esc(f.name)}" style="display:inline-flex;align-items:center;gap:6px;background:var(--orange);color:#fff;padding:3px 8px;border-radius:5px;font-size:12px;font-weight:600;text-decoration:none;margin-top:6px"><i class="ic ic-download" aria-hidden="true"></i> ดาวน์โหลด</a>`:'<div style="font-size:12px;color:var(--muted);margin-top:4px">⚠ ไม่มีลิงก์ดาวน์โหลด</div>'}
                    </div>
                  `).join('')}
                `:`
                  ${(o.fileUrls||[]).filter(f=>f&&safeUrl(f.url)).map(f=>`
                    <div style="margin-top:4px">
                      <a href="${safeUrl(f.url)}" target="_blank" rel="noopener" download="${esc(f.name)}"
                        style="display:inline-flex;align-items:center;gap:6px;background:var(--orange);color:#fff;padding:4px 10px;border-radius:6px;font-size:12px;font-weight:600;text-decoration:none">
                        <i class="ic ic-download" aria-hidden="true"></i> ${esc(f.name)}
                      </a>
                    </div>
                  `).join('')}
                  ${!(o.fileUrls||[]).filter(f=>f&&f.url).length?`<div style="font-size:12px;color:var(--muted);margin-top:4px">⚠ ไม่มีลิงก์ดาวน์โหลด (order เก่า)</div>`:''}
                `}
                <div>เทคโนโลยี: <span style="color:var(--text)">${esc(o.tech||'—')}</span></div>
                <div>วัสดุ/สี: <span style="color:var(--text)">${esc(o.material||o.mat||'—')} / ${esc(o.color||'—')}</span></div>
                <div>ขนาด: <span style="color:var(--text)">${esc(o.size||'—')} mm</span></div>
                <div>จำนวน: <span style="color:var(--text)">${esc(o.qty||1)} ชิ้น</span></div>
                <div>Infill: <span style="color:var(--text)">${esc(o.infill||'—')}%</span></div>
                <div>Layer: <span style="color:var(--text)">${esc(o.layer||'—')}</span></div>
                ${o.note?`<div>หมายเหตุ: <span style="color:var(--text)">${esc(o.note)}</span></div>`:''}
                ${o.coupon?`<div>Coupon: <span style="color:var(--green)">${esc(o.coupon)}</span>${o.discount?` (-฿${esc(o.discount)})`:''}</div>`:''}
              </div>
            </div>
            <div>
              <div style="font-weight:700;margin-bottom:8px;color:var(--orange)"><i class="ic ic-truck" aria-hidden="true"></i> ที่อยู่จัดส่ง</div>
              <div style="display:flex;flex-direction:column;gap:4px;color:var(--muted)">
                <div>ชื่อ: <span style="color:var(--text);font-weight:600">${esc(o.name||'—')}</span></div>
                <div>เบอร์: <span style="color:var(--text)">${esc(o.phone||'—')}</span></div>
                <div>อีเมล: <span style="color:var(--text)">${esc((o.userId?.email)||o.email||'—')}</span></div>
                <div>ที่อยู่: <span style="color:var(--text)">${esc(o.addr||'—')}</span></div>
                <div style="margin-top:8px">วันที่สั่ง: <span style="color:var(--text)">${esc(o.date)}</span></div>
                <div>วิธีส่ง: <span style="color:var(--text)">${esc(o.shippingMethod||'—')}</span>${o.shipping>0?` <span style="color:var(--orange)">(+฿${esc(o.shipping)})</span>`:' <span style="color:var(--green)">(ฟรี)</span>'}</div>
                <div>ราคารวม: <span style="color:var(--orange);font-weight:700;font-size:15px">฿${esc(o.price)}</span>${priceFlag(o,true)}</div>
                <div style="margin-top:10px">
                  <div style="font-weight:600;margin-bottom:6px;font-size:13px"><i class="ic ic-truck" aria-hidden="true"></i> เลขพัสดุ</div>
                  <div style="display:flex;gap:8px;align-items:center">
                    <input id="tracking-${esc(o._id)}" type="text" value="${esc(o.trackingNumber||'')}" placeholder="กรอกเลขพัสดุ" 
                      style="flex:1;padding:8px 10px;background:var(--surface);border:1px solid var(--border);border-radius:8px;color:var(--text);font-family:var(--mono);font-size:13px">
                    <button onclick="saveTracking('${esc(o._id)}')" 
                      style="padding:8px 14px;background:var(--orange);color:#fff;border:none;border-radius:8px;font-family:var(--font);font-size:13px;font-weight:600;cursor:pointer;white-space:nowrap">
                      บันทึก
                    </button>
                  </div>
                  ${o.trackingNumber?`<div style="margin-top:6px;font-size:12px;color:var(--muted)">ปัจจุบัน: <span style="color:var(--green);font-weight:600">${esc(o.trackingNumber)}</span></div>`:''}
                </div>
              </div>
              ${(o.slipUrl)?`
                <div style="margin-top:12px;font-weight:700;color:var(--text)"><i class="ic ic-receipt" aria-hidden="true"></i> สลิปการโอนเงิน</div>
                <div style="margin-top:6px">
                  <a href="${safeUrl(o.slipUrl)}" target="_blank" rel="noopener">
                    <img src="${safeUrl(o.slipUrl)}" alt="สลิปการโอนเงิน" style="max-width:100%;max-height:180px;border-radius:8px;border:2px solid var(--orange);cursor:pointer">
                  </a>
                </div>
                ${o.status==='pending'?`
                  <button onclick="confirmPayment('${esc(o._id)}',this)"
                    style="margin-top:10px;width:100%;padding:10px;background:#22c55e;color:#fff;border:none;border-radius:8px;font-family:var(--font);font-size:13px;font-weight:700;cursor:pointer">
                    ✓ ยืนยันการชำระเงิน → เริ่มพิมพ์
                  </button>
                `:'<div style="margin-top:8px;color:#22c55e;font-size:13px;font-weight:600">✓ ยืนยันการชำระแล้ว</div>'}
              `:`<div style="margin-top:10px;font-size:12px;color:var(--muted);padding:8px;background:var(--surface);border-radius:6px;border:1px dashed var(--border)"><i class="ic ic-hourglass" aria-hidden="true"></i> รอลูกค้าส่งสลิป</div>`}
            </div>
          </div>
        </td>
      </tr>
    `).join('')}</tbody></table>`;
    // sync orders variable สำหรับ dashboard
    orders=adminOrders;
    renderAdminDashboard();
  }).catch(e=>{
    el.innerHTML=`<div class="empty-state" style="color:var(--red)">⚠ โหลดไม่สำเร็จ: ${esc(e.message)}</div>`;
  });
}

/* ============ ถังขยะออเดอร์ ============ */
async function trashOrder(mongoId, label, btn){
  if(!confirm(`ย้ายออเดอร์ ${label} ไปถังขยะ?\n(กู้คืนได้จากเมนู ถังขยะ)`)) return;
  btn.disabled=true;
  try{ await apiCall('DELETE',`/admin/orders/${mongoId}`); renderAdminOrders(); updateTrashCount(); }
  catch(e){ btn.disabled=false; alert('ลบไม่สำเร็จ: '+e.message); }
}
let trashOrders=[];
async function updateTrashCount(){
  try{ trashOrders=await apiCall('GET','/admin/orders/trash'); }catch(e){ trashOrders=[]; }
  const c=document.getElementById('trash-count'); if(c) c.textContent=trashOrders.length?trashOrders.length:'';
  return trashOrders;
}
async function renderTrash(){
  const el=document.getElementById('adm-trash-table');
  el.innerHTML='<div class="empty-state">กำลังโหลด...</div>';
  try{ await apiCall('GET','/admin/orders/trash').then(d=>{trashOrders=d;}); }
  catch(e){ el.innerHTML=`<div class="empty-state" style="color:var(--red)">⚠ โหลดไม่สำเร็จ: ${esc(e.message)}</div>`; return; }
  const c=document.getElementById('trash-count'); if(c) c.textContent=trashOrders.length?trashOrders.length:'';
  document.getElementById('empty-trash-btn').style.display=trashOrders.length?'inline-flex':'none';
  if(!trashOrders.length){ el.innerHTML='<div class="empty-state"><div style="font-size:36px;opacity:.3"><i class="ic ic-trash" aria-hidden="true"></i></div><div>ถังขยะว่าง</div></div>'; return; }
  const fmt=d=>d?new Date(d).toLocaleString('th-TH',{day:'numeric',month:'short',year:'2-digit',hour:'2-digit',minute:'2-digit'}):'—';
  el.innerHTML=`<table class="hist-table"><thead><tr><th>เลขที่</th><th>ลูกค้า</th><th>ราคา</th><th>ลบเมื่อ</th><th></th></tr></thead><tbody>${trashOrders.map(o=>`
    <tr>
      <td style="font-family:var(--mono);font-size:12px">${esc(o.orderId||o._id)}</td>
      <td><div style="font-weight:600">${esc(o.name||o.userId?.name||'—')}</div><div style="font-size:12px;color:var(--muted)">${esc(o.files||'')}</div></td>
      <td style="color:var(--orange);font-weight:600">฿${esc(o.price)}</td>
      <td style="font-size:12px;color:var(--muted)">${fmt(o.deletedAt)}</td>
      <td style="white-space:nowrap;text-align:right">
        <button class="btn btn-sm" style="background:var(--surface);border:1px solid var(--border);color:var(--text)" onclick="restoreOrder('${esc(o._id)}',this)">↩ กู้คืน</button>
        <button class="btn btn-danger btn-sm" onclick="purgeOrder('${esc(o._id)}','${esc(o.orderId||o._id)}',this)">ลบถาวร</button>
      </td>
    </tr>`).join('')}</tbody></table>`;
}
async function restoreOrder(mongoId, btn){
  btn.disabled=true;
  try{ await apiCall('POST',`/admin/orders/${mongoId}/restore`); renderTrash(); renderAdminOrders(); }
  catch(e){ btn.disabled=false; alert('กู้คืนไม่สำเร็จ: '+e.message); }
}
async function purgeOrder(mongoId, label, btn){
  if(!confirm(`ลบออเดอร์ ${label} ถาวร?\n\nข้อมูลจะถูกลบออกจาก database และกู้คืนไม่ได้อีก`)) return;
  btn.disabled=true;
  try{ await apiCall('DELETE',`/admin/orders/${mongoId}/permanent`); renderTrash(); }
  catch(e){ btn.disabled=false; alert('ลบไม่สำเร็จ: '+e.message); }
}
async function emptyTrash(){
  if(!trashOrders.length) return;
  if(!confirm(`ลบออเดอร์ทั้งหมด ${trashOrders.length} รายการในถังขยะถาวร?\n\nข้อมูลจะถูกลบออกจาก database และกู้คืนไม่ได้อีก`)) return;
  const btn=document.getElementById('empty-trash-btn'); btn.disabled=true;
  const fails=[];
  for(const o of trashOrders){ try{ await apiCall('DELETE',`/admin/orders/${o._id}/permanent`); }catch(e){ fails.push(o.orderId||o._id); } }
  btn.disabled=false; renderTrash();
  if(fails.length) alert('ลบไม่สำเร็จ '+fails.length+' รายการ: '+fails.join(', '));
}

async function confirmPayment(mongoId, btn){
  btn.disabled=true; btn.textContent='กำลังยืนยัน...';
  try{
    await apiCall('PUT',`/admin/orders/${mongoId}/confirm-payment`,{});
    renderAdminOrders();
  }catch(e){
    btn.disabled=false; btn.textContent='✓ ยืนยันการชำระเงิน → เริ่มพิมพ์';
    alert('เกิดข้อผิดพลาด: '+e.message);
  }
}

function toggleOrderDetail(id){
  const el=document.getElementById(id);
  if(el) el.style.display=el.style.display==='none'?'table-row':'none';
}
async function advanceAdminOrder(mongoId, currentIdx, btn){
  const nextIdx=currentIdx+1;
  if(nextIdx>=STATUS_STEPS.length) return;
  const nextStatus=STATUS_STEPS[nextIdx];
  btn.disabled=true; btn.textContent='กำลังอัปเดต...';
  try{
    await apiCall('PUT',`/admin/orders/${mongoId}/status`,{status:nextStatus});
    renderAdminOrders(); // reload ทั้งหมด
  }catch(e){
    btn.disabled=false;
    btn.textContent=`→ ${STATUS_LABEL[nextStatus]}`;
    alert('อัปเดตไม่สำเร็จ: '+e.message);
  }
}
function renderPriceInputs(){document.getElementById('fdm-price-inputs').innerHTML=Object.entries(adminSettings.fdmMats).map(([n,m])=>`<div class="price-input-row"><div class="pir-label">${n}</div><div class="pir-input"><input type="number" value="${m.rate}" min="0.5" step="0.1" onchange="adminSettings.fdmMats['${n}'].rate=+this.value;saveAdminSettings()"><span class="pir-unit">฿/g</span></div></div>`).join('');document.getElementById('sla-price-inputs').innerHTML=Object.entries(adminSettings.slaMats).map(([n,m])=>`<div class="price-input-row"><div class="pir-label">${n}</div><div class="pir-input"><input type="number" value="${m.rate}" min="1" step="0.1" onchange="adminSettings.slaMats['${n}'].rate=+this.value;saveAdminSettings()"><span class="pir-unit">฿/g</span></div></div>`).join('');document.getElementById('adm-time-rate').value=adminSettings.timeRate||40;}
function renderMaterialToggles(){
  document.getElementById('t-fdm').className='toggle'+(adminSettings.fdmEnabled?' on':'');
  document.getElementById('t-sla').className='toggle'+(adminSettings.slaEnabled?' on':'');
  renderColorMasterList();
  renderColorMatrix();
  buildColorRow();
}

function renderColorMasterList(){
  const el=document.getElementById('color-master-list');
  if(!el) return;
  el.innerHTML=Object.entries(adminSettings.colors).map(([hex,c])=>`
    <div style="display:flex;align-items:center;justify-content:space-between;padding:9px 16px;border-bottom:1px solid var(--border)">
      <div style="display:flex;align-items:center;gap:10px">
        <div style="width:22px;height:22px;border-radius:50%;background:${hex};border:1px solid rgba(255,255,255,.2);flex-shrink:0"></div>
        <span style="font-size:13px;font-weight:500">${esc(c.name)}</span>
        <span style="font-size:12px;color:var(--muted);font-family:var(--mono)">${hex}</span>
      </div>
      <button onclick="deleteColor('${hex}')" style="background:none;border:none;color:var(--muted);cursor:pointer;font-size:16px;padding:0 4px" title="ลบ">✕</button>
    </div>
  `).join('');
}

function renderColorMatrix(){
  const wrap=document.getElementById('color-matrix-wrap');
  if(!wrap) return;
  const allColors=Object.entries(adminSettings.colors);
  const fdmMats=Object.keys(adminSettings.fdmMats);
  const slaMats=Object.keys(adminSettings.slaMats);
  const allMats=[...fdmMats,...slaMats];
  allMats.forEach(mat=>{
    if(!adminSettings.colorMatrix) adminSettings.colorMatrix={};
    if(!adminSettings.colorMatrix[mat]) adminSettings.colorMatrix[mat]={};
    allColors.forEach(([hex])=>{if(adminSettings.colorMatrix[mat][hex]===undefined) adminSettings.colorMatrix[mat][hex]=true;});
  });
  const thSt='padding:8px 10px;font-size:12px;font-weight:700;color:var(--muted);text-transform:uppercase;letter-spacing:.5px;white-space:nowrap;border-bottom:1px solid var(--border);text-align:center';
  const matTh=allMats.map(mat=>{
    const fdm=fdmMats.includes(mat);
    return `<th style="${thSt}"><div style="color:var(--text);font-size:12px">${mat}</div><div style="font-size:11px;color:${fdm?'#34d399':'#60a5fa'};margin-top:2px">${fdm?'FDM':'SLA'}</div></th>`;
  }).join('');
  const rows=allColors.map(([hex,c])=>`
    <tr>
      <td style="padding:8px 12px;border-bottom:1px solid var(--border);white-space:nowrap">
        <div style="display:flex;align-items:center;gap:8px">
          <div style="width:16px;height:16px;border-radius:50%;background:${hex};border:1px solid rgba(255,255,255,.2);flex-shrink:0"></div>
          <span style="font-size:12px">${esc(c.name)}</span>
        </div>
      </td>
      ${allMats.map(mat=>{
        const on=(adminSettings.colorMatrix[mat]||{})[hex]!==false;
        return '<td style="padding:6px 8px;text-align:center;border-bottom:1px solid var(--border)"><div class="toggle'+(on?' on':'')+'" onclick="toggleColorForMat(\'' +mat+ '\',\'' +hex+ '\')" style="margin:0 auto"></div></td>';
      }).join('')}
    </tr>
  `).join('');
  wrap.innerHTML=`<table style="border-collapse:collapse;width:100%;min-width:500px"><thead><tr><th style="${thSt};text-align:left;padding-left:12px">สี</th>${matTh}</tr></thead><tbody>${rows}</tbody></table>`;
}

function toggleColorForMat(mat,hex){
  if(!adminSettings.colorMatrix) adminSettings.colorMatrix={};
  if(!adminSettings.colorMatrix[mat]) adminSettings.colorMatrix[mat]={};
  adminSettings.colorMatrix[mat][hex]=(adminSettings.colorMatrix[mat][hex]===false);
  saveAdminSettings();
  renderColorMatrix();
}

function showAddColorDialog(){
  const dialog=document.getElementById('add-color-dialog');
  if(!dialog){alert('ไม่พบ dialog');return;}
  dialog.style.display='block';
  dialog.scrollIntoView({behavior:'smooth',block:'nearest'});
}

function confirmAddColor(){
  const hex=document.getElementById('new-color-hex').value;
  const name=document.getElementById('new-color-name').value.trim();
  if(!name){alert('กรุณาใส่ชื่อสี');return;}
  adminSettings.colors[hex]={name,on:true};
  if(!adminSettings.colorMatrix) adminSettings.colorMatrix={};
  const allMats=[...Object.keys(adminSettings.fdmMats),...Object.keys(adminSettings.slaMats)];
  allMats.forEach(mat=>{if(!adminSettings.colorMatrix[mat]) adminSettings.colorMatrix[mat]={};adminSettings.colorMatrix[mat][hex]=true;});
  saveAdminSettings();
  document.getElementById('add-color-dialog').style.display='none';
  document.getElementById('new-color-name').value='';
  renderMaterialToggles();
}

function deleteColor(hex){
  const name=adminSettings.colors[hex]?.name||hex;
  if(!confirm('ลบสี "'+name+'" ออกจากทุกวัสดุ?')) return;
  delete adminSettings.colors[hex];
  if(adminSettings.colorMatrix) Object.keys(adminSettings.colorMatrix).forEach(mat=>{delete adminSettings.colorMatrix[mat][hex];});
  saveAdminSettings();
  renderMaterialToggles();
}

function toggleSetting(key){if(key==='fdm')adminSettings.fdmEnabled=!adminSettings.fdmEnabled;else adminSettings.slaEnabled=!adminSettings.slaEnabled;saveAdminSettings();renderMaterialToggles();}
function saveAdminSettings(){
  adminSettings.timeRate=parseInt(document.getElementById('adm-time-rate')?.value||40);
  localStorage.setItem('p3d_settings_cache',JSON.stringify(adminSettings));
  // save ผ่าน API เพื่อให้ user ทุกคนเห็น settings เดียวกัน
  apiCall('PUT','/settings/admin',adminSettings).catch(e=>console.warn('save settings:',e.message));
  buildMaterialGrid();buildColorRow();recalc();
}
async function loadCoupons(){
  try{coupons=await apiCall('GET','/admin/coupons');}catch(e){console.warn('load coupons:',e.message);}
  renderCouponList();renderAdminDashboard();
}
async function saveCoupons(){
  try{coupons=await apiCall('PUT','/admin/coupons',coupons);}catch(e){alert('บันทึก Coupon ไม่สำเร็จ: '+e.message);}
  renderCouponList();
}
function addCoupon(){const code=document.getElementById('new-coupon-code').value.trim().toUpperCase();const val=parseFloat(document.getElementById('new-coupon-val').value);const type=document.getElementById('new-coupon-type').value;if(!code||!val){alert('กรุณากรอกรหัสและส่วนลด');return;}if(!/^[A-Z0-9_-]{2,30}$/.test(code)){alert('รหัสใช้ได้เฉพาะ A-Z, 0-9, _ และ - (2-30 ตัว)');return;}if(type==='percent'&&val>100){alert('ส่วนลดเปอร์เซ็นต์ต้องไม่เกิน 100');return;}if(coupons.find(c=>c.code===code)){alert('รหัสนี้มีอยู่แล้ว');return;}coupons.push({code,type,val,used:0});document.getElementById('new-coupon-code').value='';document.getElementById('new-coupon-val').value='';saveCoupons();}
function deleteCoupon(i){if(!confirm('ลบ Coupon '+coupons[i]?.code+'?'))return;coupons.splice(i,1);saveCoupons();}
function renderCouponList(){const el=document.getElementById('coupon-list');if(!coupons.length){el.innerHTML='<div style="padding:1rem;text-align:center;color:var(--muted)">ยังไม่มี Coupon</div>';return;}el.innerHTML=`<table class="hist-table"><thead><tr><th>รหัส</th><th>ส่วนลด</th><th>ใช้ไปแล้ว</th><th></th></tr></thead><tbody>${coupons.map((c,i)=>`<tr><td style="font-family:var(--mono);font-weight:700">${esc(c.code)}</td><td>${c.type==='percent'?esc(c.val)+'%':'฿'+esc(c.val)}</td><td>${esc(c.used||0)} ครั้ง</td><td><button onclick="deleteCoupon(${i})" class="btn btn-danger btn-sm">ลบ</button></td></tr>`).join('')}</tbody></table>`;}
function toggleFaq(el){const a=el.nextElementSibling,isOpen=a.classList.contains('on');document.querySelectorAll('.faq-a.on').forEach(x=>x.classList.remove('on'));document.querySelectorAll('.faq-q span').forEach(x=>x.textContent='+');if(!isOpen){a.classList.add('on');el.querySelector('span').textContent='−';}}


/* ============ SLICER ============ */
const SLICER_URL='https://3d-printer-production.up.railway.app';
let currentFile=null;

function fmtHrs(hrs){
  const h=Math.floor(hrs),m=Math.round((hrs-h)*60);
  return h>0?`${h}h ${m}m`:`${m}m`;
}

/* Export scaled STL — อ่านจาก raw binary buffer โดยตรง แล้ว apply scale */
function exportScaledSTLBlob(){
  const buf = window._origSTLBuffer;
  if(!buf) return null;

  const sx = S.sx || 1, sy = S.sy || 1, sz = S.sz || 1;
  // ถ้า scale = 1 ทุกแกน ส่ง original ไปเลย
  if(sx===1 && sy===1 && sz===1) return new Blob([buf],{type:'application/octet-stream'});

  // Check binary STL: header 80 bytes + triCount 4 bytes
  const dv = new DataView(buf);
  const triCount = dv.getUint32(80, true);
  const expectedSize = 84 + triCount * 50;

  if(buf.byteLength !== expectedSize || triCount === 0){
    // ASCII STL — ไม่ scale แล้วส่งตรงๆ (rare case)
    console.warn('[STL export] ASCII STL detected, cannot scale — sending original');
    return new Blob([buf],{type:'application/octet-stream'});
  }

  // Clone buffer and scale vertex positions in place
  const out = buf.slice(0); // copy
  const od  = new DataView(out);
  let offset = 84;
  for(let i = 0; i < triCount; i++){
    // skip normal (12 bytes) — recalc after
    const nOff = offset;
    offset += 12;
    // 3 vertices × 3 floats each
    const vStart = offset;
    for(let v = 0; v < 3; v++){
      const x = od.getFloat32(offset,    true) * sx; od.setFloat32(offset,    x, true); offset+=4;
      const y = od.getFloat32(offset,    true) * sy; od.setFloat32(offset,    y, true); offset+=4;
      const z = od.getFloat32(offset,    true) * sz; od.setFloat32(offset,    z, true); offset+=4;
    }
    // Recompute face normal from scaled vertices
    const ax=od.getFloat32(vStart,    true), ay=od.getFloat32(vStart+4, true), az=od.getFloat32(vStart+8, true);
    const bx=od.getFloat32(vStart+12, true), by=od.getFloat32(vStart+16,true), bz=od.getFloat32(vStart+20,true);
    const cx=od.getFloat32(vStart+24, true), cy=od.getFloat32(vStart+28,true), cz=od.getFloat32(vStart+32,true);
    const ux=bx-ax,uy=by-ay,uz=bz-az, vx=cx-ax,vy=cy-ay,vz=cz-az;
    let nx=uy*vz-uz*vy, ny=uz*vx-ux*vz, nz=ux*vy-uy*vx;
    const len=Math.sqrt(nx*nx+ny*ny+nz*nz)||1;
    od.setFloat32(nOff,    nx/len, true);
    od.setFloat32(nOff+4,  ny/len, true);
    od.setFloat32(nOff+8,  nz/len, true);
    offset += 2; // attribute byte count
  }
  return new Blob([out],{type:'application/octet-stream'});
}

let isSlicing=false; // lock — ป้องกัน estimate ซ้อนกัน

async function doEstimate(){
  // ถ้ากำลัง slice อยู่ → แสดงแจ้งเตือนและหยุด
  if(isSlicing){
    showSliceStatus('กำลังประเมินอยู่ รอให้เสร็จก่อน','error');
    return;
  }
  // ใช้ไฟล์ของโมเดลที่เลือกอยู่เสมอ (เดิมถ้าเป็น STEP/3MF จะเผลอส่ง STL ไฟล์ก่อนหน้าไปคิดราคา)
  const am=models.find(x=>x.id===activeModelId);
  if(am){
    if(am.converting){showSliceStatus('กำลังเตรียมโมเดล รอสักครู่','error');return;}
    currentFile=am.file;
    window._origSTLBuffer=window._allSTLBuffers[am.id]||null;
  }
  if(!currentFile){
    showSliceStatus('⚠ กรุณาอัปโหลดไฟล์ก่อน','error');
    unlockEstimateBtn();
    return;
  }
  if(S.x>245||S.y>245||S.z>245){showSliceStatus('⚠ ขนาดเกิน 245mm — ปรับ scale ก่อน','error');return;}
  if(S.x<=0||S.y<=0||S.z<=0){showSliceStatus('⚠ กรุณาอัปโหลดไฟล์ก่อน','error');return;}

  isSlicing=true; // lock
  showSliceStatus('กำลังคำนวณราคา... อาจใช้เวลา 1-2 นาที','loading');
  document.getElementById('bb-time').textContent='กำลังคำนวณราคา... อาจใช้เวลา 1-2 นาที';

  // ส่ง STL ที่ scale แล้วจาก geometry จริง แทนที่จะส่ง scale parameter
  const scaledBlob = exportScaledSTLBlob();
  const fileToSend = scaledBlob
    ? new File([scaledBlob], currentFile.name.replace(/\.[^.]+$/,'')+`_scaled.stl`, {type:'application/octet-stream'})
    : currentFile; // fallback ถ้า mesh ยังไม่โหลด

  const formData=new FormData();
  formData.append('file', fileToSend);
  formData.append('material',      S.matName || 'PLA');
  formData.append('technology',    S.tech    || 'fdm');
  formData.append('layer_height',  String(S.layerVal || 0.16));
  formData.append('layer',         String(S.layerVal || 0.16));
  formData.append('infill',        String(S.infill   || 25));
  formData.append('infill_percentage', String(S.infill || 25));
  formData.append('support_material', '1');
  formData.append('support', 'true');

  console.log('[doEstimate] sending scaled STL →', {
    origFile: currentFile.name,
    scaledSize: scaledBlob?.size,
    scale: [S.sx,S.sy,S.sz],
    targetSize: [S.x.toFixed(1),S.y.toFixed(1),S.z.toFixed(1)],
    infill: S.infill, layer: S.layerVal
  });

  try{
    const res = await fetch(`${SLICER_URL}/slice`,{method:'POST',body:formData});
    const rawText = await res.text();
    let raw={};
    try{ raw=JSON.parse(rawText); }
    catch(e){
      showSliceStatus(`⚠ API ไม่ได้ส่ง JSON (status ${res.status})`,'error');
      sliceResult=null;recalc();return;
    }
    console.log('[API raw response]', raw);
    if(!res.ok) throw new Error(raw.error||raw.message||`Server error ${res.status}`);

    // Normalise field names
    const weight =
      raw.weight_g ?? raw.weight ?? raw.filament_weight_g ??
      raw.mass_g   ?? raw.filament_used_g ?? raw.grams ?? null;
    const timeHrs =
      raw.print_time_hrs   ?? raw.print_time_hours ?? raw.time_hours ??
      raw.estimated_time_hours ??
      (raw.print_time_seconds!=null ? raw.print_time_seconds/3600 :
      (raw.print_time_minutes!=null ? raw.print_time_minutes/60   :
      (raw.time_seconds!=null       ? raw.time_seconds/3600       : null)));
    const timeStr =
      raw.print_time_str ?? raw.print_time ?? raw.time_string ??
      raw.estimated_time ?? (timeHrs!=null ? fmtHrs(timeHrs) : null);

    if(weight==null||timeHrs==null){
      const keys=Object.keys(raw).join(', ');
      showSliceStatus(`⚠ field ชื่อไม่ตรง — Keys: ${keys}`,'error');
      sliceResult=null;recalc();return;
    }

    sliceResult={
      weight_g:       parseFloat(weight),
      print_time_hrs: parseFloat(timeHrs),
      print_time_str: timeStr || fmtHrs(parseFloat(timeHrs)),
      slice_token:    raw.slice_token || null, // ลายเซ็นจาก server ใช้ยืนยันราคาตอนสั่งซื้อ
    };
    const activeM=models.find(m=>m.id===activeModelId);
    if(activeM) activeM.sliceResult=sliceResult;
    isSlicing=false;
    showSliceStatus(`✓ Slice สำเร็จ — ${sliceResult.weight_g.toFixed(1)}g / ${sliceResult.print_time_str}`,'success');
    recalc();
    updateEstimateBtn();
    renderModelsList();
  }catch(e){
    console.error('[doEstimate]',e);
    isSlicing=false;
    showSliceStatus(`⚠ ${e.message}`,'error');
    sliceResult=null;recalc();
    updateEstimateBtn();
    renderModelsList();
  }
}
function showSliceStatus(msg,type){
  const bbTime=document.getElementById('bb-time');
  const plain=msg.replace(/<[^>]+>/g,'');
  if(type==='loading'){
    if(bbTime) bbTime.textContent='กำลังคำนวณราคา... อาจใช้เวลา 1-2 นาที';
    updateEstimateBtn();
  } else if(type==='success'){
    if(bbTime) bbTime.textContent='เวลาพิมพ์: '+(sliceResult?sliceResult.print_time_str:'');
    updateEstimateBtn();
  } else if(type==='error'){
    if(bbTime) bbTime.textContent=plain.slice(0,80);
    updateEstimateBtn();
  } else {
    if(bbTime) bbTime.textContent=plain;
    updateEstimateBtn();
  }
}
function unlockEstimateBtn(){updateEstimateBtn();}
function hideSliceStatus(){updateEstimateBtn();}
function toggleSidebar(){
  const sb=document.querySelector('.app-body .sidebar');
  const btn=document.getElementById('toggle-left');
  const collapsed=sb.classList.toggle('collapsed');
  btn.textContent=collapsed?'▶':'◀';
  const sw=collapsed?'0px':getComputedStyle(document.documentElement).getPropertyValue('--sidebar').trim();
  btn.style.left=sw;
  const bb=document.querySelector('.bottom-bar');
  bb.style.paddingLeft=collapsed?'16px':'calc(220px + 16px)';
  const sbb=document.getElementById('sidebar-bottom-el');
  if(sbb)sbb.style.display=collapsed?'none':'block';
  setTimeout(resizeV,260);
}
function toggleSettings(){
  const sp=document.querySelector('.settings-panel');
  const btn=document.getElementById('toggle-right');
  const collapsed=sp.classList.toggle('collapsed');
  btn.textContent=collapsed?'◀':'▶';
  btn.style.right=collapsed?'0':'var(--settings)';
  setTimeout(resizeV,260);
}
let _switching=false; // flag ป้องกัน triggerReslice ล้าง cache ตอน switch model

function triggerReslice(){
  if(_switching) return;
  sliceResult=null;
  const m=models.find(m=>m.id===activeModelId);
  if(m) m.sliceResult=null;
  recalc();
  unlockEstimateBtn();
}

/* ============ INIT ============ */
// เริ่มทันทีที่ HTML พร้อม (สคริปต์เป็น defer) — ไม่รอ window 'load' ซึ่งรอรูป/ฟอนต์/สคริปต์ภายนอกทุกตัว
// (Opera ที่เปิดตัวบล็อกโฆษณา/VPN ทำให้ load มาช้ามากหรือไม่มา → ปุ่มกดไม่ติด, spinner ค้าง)
// แต่ละขั้นแยก try/catch: ขั้นหนึ่งพัง ขั้นอื่นยังทำงาน
function _safe(name,fn){try{fn();}catch(e){console.error('[init] '+name,e);}}
let _booted=false;
function bootApp(){
  if(_booted) return; _booted=true;
  _safe('hero-start',()=>document.getElementById('hero-start-btn').addEventListener('click',startApp));
  _safe('faq-cta',()=>{const f=document.getElementById('faq-cta-btn');if(f)f.addEventListener('click',startApp);});
  _safe('viewer',initViewer);
  _safe('materials',buildMaterialGrid);
  _safe('colors',buildColorRow);
  _safe('dims',syncDim);
  _safe('addrs',renderAddrs);
  _safe('tech',()=>{
    document.getElementById('tech-fdm').classList.toggle('disabled',!adminSettings.fdmEnabled);
    document.getElementById('tech-sla').classList.toggle('disabled',!adminSettings.slaEnabled);
  });
  _safe('usernav',setupUserNav);
  _safe('auth',initAuth); // restore session ถ้ามี token เก่า
}
// รอให้ทั้งไฟล์นี้รันจบก่อน (ตัวแปร let ด้านล่างต้องถูกประกาศแล้ว) — DOMContentLoaded มาหลังสคริปต์ defer เสมอ
if(document.readyState==='complete') setTimeout(bootApp,0); else document.addEventListener('DOMContentLoaded',bootApp);

// ทุก upload ผ่าน addModels() เดียวกันเสมอ — ไม่ว่าจะมาจาก viewer หรือ Models panel
document.getElementById('file-input').addEventListener('change',function(e){
  if(e.target.files.length) addModels(e.target.files);
  e.target.value='';
});

window.addEventListener('resize',resizeV);

/* ===== MULTI-MODEL MANAGEMENT ===== */
let models=[];
let activeModelId=null;
window._allSTLBuffers={};

function genId(){return Date.now().toString(36)+Math.random().toString(36).slice(2,5);}

function addModels(files){
  const allowed=['.stl','.step','.stp','.3mf','.obj'];
  const validFiles=[...files].filter(f=>allowed.some(ext=>f.name.toLowerCase().endsWith(ext)));
  if(!validFiles.length) return;
  validFiles.forEach(f=>{
    const id=genId();
    const m={id,file:f,name:f.name,size:'—',qty:1,active:false,nonManifold:false,sliceResult:null,fileUrl:null,uploading:true,
      // per-model settings — copy จาก global S ตอนสร้าง
      settings:{tech:S.tech,mat:S.mat,matName:S.matName,color:S.color,infill:S.infill,layerVal:S.layerVal,ql:S.ql,support:S.support}};
    models.push(m);
    renderModelsList();
    document.getElementById('upload-area').style.display='none';
    setViewerStatus(`กำลังอ่านไฟล์ “${f.name}”`,'busy',`${(f.size/1048576).toFixed(1)} MB`);
    const r=new FileReader();
    r.onerror=()=>{ m.convertError=true; renderModelsList(); hideViewerStatus(); showSliceStatus('⚠ อ่านไฟล์ไม่สำเร็จ ลองอัปโหลดใหม่','error'); };
    r.onload=ev=>{
      // STL only สำหรับ viewer และ slicer
      const lower=f.name.toLowerCase();
      if(lower.endsWith('.step')||lower.endsWith('.stp')){
        // STEP → แปลงเป็น STL ในเบราว์เซอร์ (OpenCascade) เพื่อพรีวิวและส่งไป slice
        document.getElementById('upload-area').style.display='none';
        m.converting=true; renderModelsList();
        stepToSTL(ev.target.result,f.name).then(stl=>{
          window._allSTLBuffers[id]=stl;
          m.converting=false;
          if(!activeModelId||activeModelId===id) setActiveModel(id); else { renderModelsList(); hideViewerStatus(); }
          showSliceStatus('แปลงไฟล์ STEP สำเร็จ — กด “คำนวณราคา”','info');
        }).catch(err=>{
          console.error('[STEP]',err);
          m.converting=false; m.convertError=true; renderModelsList(); hideViewerStatus();
          showSliceStatus('⚠ เปิดไฟล์ STEP นี้ไม่ได้ — ลอง export เป็น STL แล้วอัปโหลดใหม่','error');
        });
      } else if(lower.endsWith('.stl')){
        window._allSTLBuffers[id]=ev.target.result;
        const dv=new DataView(ev.target.result);
        m.nonManifold=dv.getUint32(80,true)<4;
        document.getElementById('upload-area').style.display='none';
        if(!activeModelId) setActiveModel(id);
        else { renderModelsList(); hideViewerStatus(); }
      } else if(lower.endsWith('.3mf')){
        // 3MF → อ่าน mesh ในเบราว์เซอร์ (zip + XML) เพื่อพรีวิว แสดงขนาดจริง และส่งไปคำนวณราคา
        m.converting=true; renderModelsList();
        threeMfToSTL(ev.target.result,f.name).then(stl=>{
          window._allSTLBuffers[id]=stl;
          m.converting=false;
          if(!activeModelId||activeModelId===id) setActiveModel(id); else { renderModelsList(); hideViewerStatus(); }
          showSliceStatus('โหลดไฟล์ 3MF แล้ว — เลือกวัสดุ/สี แล้วกด “คำนวณราคา”','info');
        }).catch(err=>{
          console.error('[3MF]',err);
          // พรีวิวไม่ได้ → ยังส่งไฟล์ 3MF ตรงไปคำนวณราคาได้เหมือนเดิม
          m.converting=false; m.noPreview=true;
          if(!activeModelId){ activeModelId=id; m.active=true; }
          renderModelsList(); hideViewerStatus();
          showSliceStatus('พรีวิวไฟล์ 3MF นี้ไม่ได้ แต่ยังกด “คำนวณราคา” ได้ตามปกติ','info');
        });
      } else {
        // OBJ — ไม่มี viewer แต่เก็บไว้ในระบบ
        if(!activeModelId){ activeModelId=id; m.active=true; }
        renderModelsList(); hideViewerStatus();
      }
      // upload ไป Cloudinary ใน background
      uploadFileToCloud(m);
    };
    r.readAsArrayBuffer(f);
  });
  showSliceStatus('โหลดโมเดลแล้ว — เลือกวัสดุ/สี แล้วกด “คำนวณราคา”','info');
  unlockEstimateBtn();
}

async function uploadFileToCloud(m){
  if(!authToken){ m.uploading=false; m.pendingUpload=true; renderModelsList(); return; } // อัปโหลดหลัง login
  try{
    const formData=new FormData();
    formData.append('file', m.file);
    const r=await fetch(`${API}/upload-file`,{
      method:'POST',
      headers: authToken?{Authorization:`Bearer ${authToken}`}:{},
      body:formData,
    });
    const data=await r.json();
    if(data.url){
      m.fileUrl=data.url;
      m.uploading=false;
      renderModelsList();
      console.log('[Upload] File saved:', data.url);
    }
  }catch(e){
    m.uploading=false;
    console.warn('[Upload] Failed:', e.message);
  }
}

/* ============ STEP → STL (OpenCascade WASM, โหลดเฉพาะตอนมีไฟล์ STEP) ============ */
const OCCT_BASE='vendor/occt/'; // เก็บไว้ในเว็บเอง ไม่พึ่ง CDN (กันไฟล์ถูกแก้ระหว่างทาง/ถูกบล็อก)
let _occtPromise=null;
// แสดงสถานะกลางจอตัวโชว์โมเดล — pct: ตัวเลข 0-100, 'busy' = แถบวิ่ง, null = ไม่มีแถบ
function setViewerStatus(text,pct=null,sub=''){
  const box=document.getElementById('viewer-loading'); if(!box) return;
  box.style.display='flex';
  const t=document.getElementById('viewer-loading-text'); if(t) t.textContent=text;
  const s=document.getElementById('viewer-loading-sub'); if(s) s.textContent=sub;
  const bar=document.getElementById('viewer-loading-bar'), fill=document.getElementById('viewer-loading-fill');
  if(bar){
    bar.style.display=pct===null?'none':'block';
    bar.classList.toggle('indeterminate',pct==='busy');
    if(fill&&typeof pct==='number') fill.style.width=Math.max(2,Math.min(100,pct))+'%';
  }
  const bb=document.getElementById('bb-time'); if(bb) bb.textContent=text+(typeof pct==='number'?` ${Math.round(pct)}%`:'');
}
function hideViewerStatus(){const b=document.getElementById('viewer-loading');if(b)b.style.display='none';}
const nextPaint=()=>new Promise(r=>requestAnimationFrame(()=>setTimeout(r,30)));

// ดาวน์โหลดตัวแปลง (wasm ~7.6MB) เองเพื่อแสดง % ได้ — ครั้งต่อไปเบราว์เซอร์ใช้จากแคช
async function fetchWithProgress(url,onPct){
  const r=await fetch(url); if(!r.ok) throw new Error('HTTP '+r.status);
  const total=+r.headers.get('content-length')||7604031;
  if(!r.body||!r.body.getReader) return new Uint8Array(await r.arrayBuffer());
  const reader=r.body.getReader(); const chunks=[]; let got=0;
  for(;;){const {done,value}=await reader.read(); if(done)break; chunks.push(value); got+=value.length; onPct(Math.min(99,got/Math.max(total,got)*100));}
  const out=new Uint8Array(got); let o=0; for(const c of chunks){out.set(c,o);o+=c.length;} return out;
}
// ตัวอ่าน STEP ทำงานใน Web Worker (ดู vendor/occt/step-worker.js) — หน้าเว็บไม่ค้างระหว่างอ่าน และใช้ CSP เข้มได้
let _occtWorker=null,_occtSeq=0;const _occtWait={};
function _occtCall(msg,transfer){
  return new Promise((res,rej)=>{const id=++_occtSeq;_occtWait[id]={res,rej};_occtWorker.postMessage({...msg,id},transfer||[]);});
}
function loadOcct(onPct){
  if(_occtPromise) return _occtPromise;
  _occtPromise=(async()=>{
    _occtWorker=new Worker(OCCT_BASE+'step-worker.js');
    _occtWorker.onmessage=ev=>{const w=_occtWait[ev.data.id];if(!w)return;delete _occtWait[ev.data.id];ev.data.ok||ev.data.meshes?w.res(ev.data):w.rej(new Error(ev.data.error||'อ่านไฟล์ STEP ไม่สำเร็จ'));};
    _occtWorker.onerror=ev=>{Object.values(_occtWait).forEach(w=>w.rej(new Error('โหลดตัวอ่านไฟล์ STEP ไม่สำเร็จ')));};
    let wasmBinary=null;
    try{ wasmBinary=await fetchWithProgress(OCCT_BASE+'occt-import-js.wasm',p=>onPct&&onPct(p)); }catch(e){ console.warn('[STEP] wasm progress fetch failed, fallback',e); }
    await _occtCall({type:'init',wasmBinary},wasmBinary?[wasmBinary.buffer]:[]);
    return {
      ReadStepFile:async(bytes,params)=>{
        const r=await _occtCall({type:'read',buffer:bytes.buffer,params},[bytes.buffer]);
        return {success:r.ok,meshes:(r.meshes||[]).map(m=>({attributes:{position:{array:m.position}},index:{array:m.index}}))};
      }
    };
  })().catch(e=>{_occtPromise=null;if(_occtWorker){_occtWorker.terminate();_occtWorker=null;}throw e;});
  return _occtPromise;
}
async function stepToSTL(arrayBuffer,fname=''){
  const label=fname?`“${fname}”`:'ไฟล์ STEP';
  const firstTime=!_occtPromise;
  setViewerStatus('กำลังเตรียมตัวแปลงไฟล์ STEP',firstTime?0:'busy',firstTime?'ครั้งแรกต้องดาวน์โหลดตัวแปลงประมาณ 7.6 MB ครั้งต่อไปจะเร็วขึ้น':'');
  const occt=await loadOcct(p=>setViewerStatus('กำลังดาวน์โหลดตัวแปลงไฟล์ STEP',p,'ครั้งแรกต้องดาวน์โหลดประมาณ 7.6 MB ครั้งต่อไปจะเร็วขึ้น'));
  const mb=(arrayBuffer.byteLength/1048576).toFixed(1);
  setViewerStatus(`กำลังอ่านโมเดล ${label}`,'busy',`ไฟล์ ${mb} MB — ไฟล์ใหญ่หรือมีหลายชิ้นอาจใช้เวลาสักครู่ ไม่ได้ค้างนะครับ`);
  await nextPaint(); // ให้ข้อความขึ้นจอก่อนเริ่มอ่าน (ตอนอ่านเบราว์เซอร์จะไม่ว่างอัปเดตหน้าจอ)
  const res=await occt.ReadStepFile(new Uint8Array(arrayBuffer.slice(0)),{linearUnit:'millimeter',linearDeflectionType:'bounding_box_ratio',linearDeflection:0.001,angularDeflection:0.5});
  if(!res||!res.success||!res.meshes?.length) throw new Error('STEP ไม่มีรูปทรงที่อ่านได้');
  setViewerStatus('กำลังสร้างพรีวิว 3D','busy');
  await nextPaint();
  let triCount=0;
  res.meshes.forEach(m=>{triCount+=m.index.array.length/3;});
  const buf=new ArrayBuffer(84+triCount*50), dv=new DataView(buf);
  dv.setUint32(80,triCount,true);
  let off=84;
  for(const m of res.meshes){
    const P=m.attributes.position.array, I=m.index.array;
    for(let t=0;t<I.length;t+=3){
      const a=I[t]*3,b=I[t+1]*3,c=I[t+2]*3;
      const ux=P[b]-P[a],uy=P[b+1]-P[a+1],uz=P[b+2]-P[a+2],vx=P[c]-P[a],vy=P[c+1]-P[a+1],vz=P[c+2]-P[a+2];
      let nx=uy*vz-uz*vy,ny=uz*vx-ux*vz,nz=ux*vy-uy*vx;const l=Math.hypot(nx,ny,nz)||1;
      dv.setFloat32(off,nx/l,true);dv.setFloat32(off+4,ny/l,true);dv.setFloat32(off+8,nz/l,true);off+=12;
      for(const v of [a,b,c]){dv.setFloat32(off,P[v],true);dv.setFloat32(off+4,P[v+1],true);dv.setFloat32(off+8,P[v+2],true);off+=12;}
      off+=2;
    }
  }
  return buf;
}

/* ============ 3MF → STL (fflate unzip + อ่าน XML) ============ */
const FFLATE_URL='vendor/fflate.js';
let _fflatePromise=null;
function loadFflate(){
  if(window.fflate) return Promise.resolve(window.fflate);
  if(!_fflatePromise) _fflatePromise=new Promise((res,rej)=>{const s=document.createElement('script');s.src=FFLATE_URL;s.onload=()=>res(window.fflate);s.onerror=()=>{_fflatePromise=null;rej(new Error('โหลดตัวอ่าน 3MF ไม่สำเร็จ'));};document.head.appendChild(s);});
  return _fflatePromise;
}
async function threeMfToSTL(arrayBuffer,fname=''){
  setViewerStatus(`กำลังอ่านไฟล์ 3MF “${fname}”`,'busy',`${(arrayBuffer.byteLength/1048576).toFixed(1)} MB — ไฟล์ใหญ่อาจใช้เวลาสักครู่`);
  const fflate=await loadFflate();
  await nextPaint();
  const files=fflate.unzipSync(new Uint8Array(arrayBuffer),{filter:f=>/\.model$/i.test(f.name)||/\.rels$/i.test(f.name)});
  const dec=new TextDecoder();
  const norm=pth=>String(pth||'').replace(/^\//,'');
  // หาไฟล์ model หลักจาก _rels/.rels (ปกติ 3D/3dmodel.model)
  let main='3D/3dmodel.model';
  if(files['_rels/.rels']){const m=dec.decode(files['_rels/.rels']).match(/Target="([^"]+\.model)"/i); if(m) main=norm(m[1]);}
  if(!files[main]){ main=Object.keys(files).find(k=>/\.model$/i.test(k)); if(!main) throw new Error('ไม่พบโมเดลในไฟล์ 3MF'); }
  const docs={}; const parser=new DOMParser();
  const getDoc=pth=>{pth=norm(pth); if(!docs[pth]){ if(!files[pth]) throw new Error('ไม่พบ '+pth); docs[pth]=parser.parseFromString(dec.decode(files[pth]),'application/xml'); } return docs[pth]; };
  const mainDoc=getDoc(main);
  const unit=(mainDoc.documentElement.getAttribute('unit')||'millimeter').toLowerCase();
  const U={micron:.001,millimeter:1,centimeter:10,inch:25.4,foot:304.8,meter:1000}[unit]||1;
  const I=[1,0,0,0,1,0,0,0,1,0,0,0];
  const parseT=t=>{if(!t)return I;const v=t.trim().split(/\s+/).map(Number);return v.length===12&&v.every(Number.isFinite)?v:I;};
  // ต่อ transform: ใช้ a ก่อน แล้วตามด้วย b  (3MF: p' = p·M, M แบบแถว 4×3)
  const mul=(a,b)=>[
    a[0]*b[0]+a[1]*b[3]+a[2]*b[6], a[0]*b[1]+a[1]*b[4]+a[2]*b[7], a[0]*b[2]+a[1]*b[5]+a[2]*b[8],
    a[3]*b[0]+a[4]*b[3]+a[5]*b[6], a[3]*b[1]+a[4]*b[4]+a[5]*b[7], a[3]*b[2]+a[4]*b[5]+a[5]*b[8],
    a[6]*b[0]+a[7]*b[3]+a[8]*b[6], a[6]*b[1]+a[7]*b[4]+a[8]*b[7], a[6]*b[2]+a[7]*b[5]+a[8]*b[8],
    a[9]*b[0]+a[10]*b[3]+a[11]*b[6]+b[9], a[9]*b[1]+a[10]*b[4]+a[11]*b[7]+b[10], a[9]*b[2]+a[10]*b[5]+a[11]*b[8]+b[11]];
  const objIndex={};
  const findObj=(pth,oid)=>{pth=norm(pth);const key=pth+'#'+oid; if(key in objIndex) return objIndex[key];
    const doc=getDoc(pth); const o=[...doc.getElementsByTagName('object')].find(x=>x.getAttribute('id')===String(oid)); objIndex[key]=o||null; return o; };
  const tris=[]; let triCount=0;
  const emit=(pth,oid,T,depth)=>{
    if(depth>16) return;
    const o=findObj(pth,oid); if(!o) return;
    const mesh=o.getElementsByTagName('mesh')[0];
    if(mesh){
      const vs=mesh.getElementsByTagName('vertex'), ts=mesh.getElementsByTagName('triangle');
      const P=new Float32Array(vs.length*3);
      for(let i=0;i<vs.length;i++){const v=vs[i],x=+v.getAttribute('x'),y=+v.getAttribute('y'),z=+v.getAttribute('z');
        P[i*3]=(x*T[0]+y*T[3]+z*T[6]+T[9])*U; P[i*3+1]=(x*T[1]+y*T[4]+z*T[7]+T[10])*U; P[i*3+2]=(x*T[2]+y*T[5]+z*T[8]+T[11])*U;}
      const Ix=new Uint32Array(ts.length*3);
      for(let i=0;i<ts.length;i++){const t=ts[i];Ix[i*3]=+t.getAttribute('v1');Ix[i*3+1]=+t.getAttribute('v2');Ix[i*3+2]=+t.getAttribute('v3');}
      tris.push([P,Ix]); triCount+=ts.length;
    }
    const comps=o.getElementsByTagName('component');
    for(const c of comps){
      if(c.parentNode&&c.parentNode.parentNode!==o) continue;
      const cp=c.getAttribute('p:path')||c.getAttributeNS('http://schemas.microsoft.com/3dmanufacturing/production/2015/06','path')||pth;
      emit(cp,c.getAttribute('objectid'),mul(parseT(c.getAttribute('transform')),T),depth+1);
    }
  };
  const items=[...mainDoc.getElementsByTagName('item')];
  if(!items.length) throw new Error('ไฟล์ 3MF ไม่มีชิ้นงาน');
  for(const it of items){
    if(it.getAttribute('printable')==='0') continue;
    const ip=it.getAttribute('p:path')||main;
    emit(ip,it.getAttribute('objectid'),parseT(it.getAttribute('transform')),0);
  }
  if(!triCount) throw new Error('ไม่พบรูปทรงในไฟล์ 3MF');
  setViewerStatus('กำลังสร้างพรีวิว 3D','busy'); await nextPaint();
  const buf=new ArrayBuffer(84+triCount*50), dv=new DataView(buf); dv.setUint32(80,triCount,true);
  let off=84;
  for(const [P,Ix] of tris){
    for(let t=0;t<Ix.length;t+=3){
      const a=Ix[t]*3,b=Ix[t+1]*3,c=Ix[t+2]*3;
      off+=12; // normal = 0 (viewer คำนวณเอง)
      for(const v of [a,b,c]){dv.setFloat32(off,P[v],true);dv.setFloat32(off+4,P[v+1],true);dv.setFloat32(off+8,P[v+2],true);off+=12;}
      off+=2;
    }
  }
  return buf;
}

function setActiveModel(id){
  if(isSlicing) return;
  const prev=models.find(m=>m.id===activeModelId);
  if(prev){
    if(sliceResult) prev.sliceResult=sliceResult;
    // บันทึก settings ปัจจุบันลงใน model เดิม
    prev.settings={tech:S.tech,mat:S.mat,matName:S.matName,color:S.color,infill:S.infill,layerVal:S.layerVal,ql:S.ql,support:S.support};
  }
  activeModelId=id;
  models.forEach(m=>m.active=m.id===id);
  const m=models.find(m=>m.id===id);
  if(!m) return;
  // restore sliceResult global ให้ตรงกับ model ที่เลือก
  sliceResult=m.sliceResult||null;
  const buf=window._allSTLBuffers[id];
  if(!buf) return;
  window._origSTLBuffer=buf;
  currentFile=m.file;
  const savedSlice=m.sliceResult||null; // backup ก่อนทุกอย่าง
  sliceResult=savedSlice;
  _switching=true; // set ก่อน restore settings เพื่อกัน triggerReslice
  // restore settings ของ model ที่เลือก (หลัง _switching=true)
  if(m.settings){
    S.tech=m.settings.tech; S.mat=m.settings.mat; S.matName=m.settings.matName;
    S.color=m.settings.color; S.infill=m.settings.infill;
    S.layerVal=m.settings.layerVal; S.ql=m.settings.ql; S.support=m.settings.support;
    selTech(S.tech, document.getElementById('tech-'+S.tech));
    buildMaterialGrid(); buildColorRow();
    // restore S.color หลัง buildColorRow อาจ reset ทิ้ง
    S.color=m.settings.color;
    // sync color UI
    const colorHex=Object.entries(adminSettings.colors||{}).find(([,c])=>c.name===S.color)?.[0];
    if(colorHex){
      applyColor(colorHex);
      document.getElementById('clr-preview').style.background=colorHex;
      document.getElementById('clr-name').textContent=S.color;
      document.querySelectorAll('.clr-sw').forEach(sw=>{
        sw.classList.toggle('on', sw.dataset.name===S.color);
      });
    }
    document.querySelectorAll('.infill-card').forEach(c=>c.classList.toggle('on',parseInt(c.onclick?.toString().match(/\d+/)?.[0]||0)===S.infill));
    document.querySelectorAll('.layer-card').forEach(c=>c.classList.toggle('on',parseFloat(c.onclick?.toString().match(/[\d.]+/)?.[0]||0)===S.layerVal));
    S.qty=m.qty;
    const qn=document.getElementById('qty-n'); if(qn) qn.textContent=S.qty;
    // restore sliceResult หลัง buildMaterialGrid อาจล้างทิ้ง
    sliceResult=savedSlice;
    const mRef2=models.find(x=>x.id===id);
    if(mRef2) mRef2.sliceResult=savedSlice;
  }
  document.getElementById('viewer-loading').style.display='flex';
  loadModel(buf,m.name);
  setTimeout(()=>{
    // restore กลับหลัง loadModel เสร็จ
    sliceResult=savedSlice;
    const mRef=models.find(x=>x.id===id);
    if(mRef){ mRef.sliceResult=savedSlice; mRef.size=`${S.x.toFixed(1)} × ${S.y.toFixed(1)} × ${S.z.toFixed(1)} mm`; }
    _switching=false;
    renderModelsList();
    recalc();
    updateEstimateBtn();
  },800);
  renderModelsList();
}

function updateEstimateBtn(){
  // แถบล่าง: ปุ่ม “คำนวณราคา” แสดงเฉพาะตอนโมเดลที่เลือกยังไม่คำนวณ — คำนวณแล้วให้ “สั่งพิมพ์” เป็นปุ่มหลัก
  const am=models.find(x=>x.id===activeModelId), bbe=document.getElementById('bb-estimate-btn');
  if(bbe){ bbe.style.display=(am&&am.sliceResult)?'none':''; bbe.disabled=isSlicing||!am; bbe.textContent=isSlicing?'กำลังคำนวณ...':'คำนวณราคา'; }
  const btn=document.getElementById('estimate-btn');
  const inner=document.getElementById('estimate-btn-inner');
  if(!btn||!inner) return;
  btn.classList.remove('done','slicing');
  if(isSlicing){
    btn.disabled=true; btn.classList.add('slicing');
    inner.innerHTML='<div class="spinner" style="width:14px;height:14px;border-width:2px;flex-shrink:0;border-top-color:#aaa"></div> กำลังคำนวณราคา...';
    return;
  }
  const m=models.find(m=>m.id===activeModelId);
  if(m&&m.sliceResult){
    btn.disabled=true; btn.classList.add('done');
    btn.title='ประเมินราคาแล้ว — แก้ไข settings เพื่อประเมินใหม่';
    inner.innerHTML=`✓ คำนวณแล้ว · ${m.sliceResult.weight_g.toFixed(1)} กรัม · ${m.sliceResult.print_time_str}`;
  } else {
    btn.disabled=false; btn.title='';
    inner.innerHTML='คำนวณราคา';
  }
}

function removeModel(id){
  if(isSlicing&&activeModelId===id) return;
  models=models.filter(m=>m.id!==id);
  delete window._allSTLBuffers[id];
  if(activeModelId===id){
    if(models.length>0){
      const nextModel=models[0];
      const savedSlice=nextModel.sliceResult||null; // backup ก่อน setActiveModel จะล้าง
      setActiveModel(nextModel.id);
      // restore หลัง setTimeout ของ setActiveModel (800ms)
      setTimeout(()=>{
        const mRef=models.find(m=>m.id===nextModel.id);
        if(mRef&&savedSlice){ mRef.sliceResult=savedSlice; sliceResult=savedSlice; }
        renderModelsList(); recalc(); updateEstimateBtn();
      },900);
    } else {
      activeModelId=null;currentFile=null;
      window._origSTLBuffer=null;sliceResult=null;
      if(typeof meshObj!=='undefined'&&meshObj){scene.remove(meshObj);meshObj=null;}
      document.getElementById('upload-area').style.display='flex';
      document.getElementById('viewer-fname').style.display='none';
      document.getElementById('viewer-loading').style.display='none';
      recalc();updateEstimateBtn();
    }
  } else {
    recalc();
  }
  renderModelsList();
}

function changeQty(id,delta){
  const m=models.find(m=>m.id===id);
  if(!m) return;
  m.qty=Math.max(1,m.qty+delta);
  if(m.id===activeModelId) S.qty=m.qty;
  renderModelsList();
}

function calcModelPrice(m){
  if(!m||!m.sliceResult) return null;
  const tRate=adminSettings.timeRate||40;
  // ถ้าเป็น active model ใช้ S.mat ปัจจุบัน ถ้าไม่ใช่ใช้ settings ที่บันทึกไว้
  const matRate=(m.id===activeModelId)?S.mat:(m.settings?.mat||S.mat);
  const perPiece=Math.round(m.sliceResult.weight_g*matRate+m.sliceResult.print_time_hrs*tRate);
  return perPiece*(m.qty||1);
}

function recalcTotal(){
  let total=0,any=false,allDone=true;
  const tRate=adminSettings.timeRate||40;
  models.forEach(m=>{
    if(!m.sliceResult){allDone=false;return;}
    // ใช้ settings ของแต่ละ model คำนวณ ถ้าไม่มีใช้ global S
    const matRate=(m.settings?.mat)||S.mat;
    const perPiece=Math.round(m.sliceResult.weight_g*matRate+m.sliceResult.print_time_hrs*tRate);
    total+=perPiece*(m.qty||1);
    any=true;
  });
  const bb=document.getElementById('bb-price');
  if(any){
    bb.textContent=`฿${total} THB`;bb.classList.remove('bb-hidden');
    const co=document.getElementById('checkout-btn');
    const sq=document.getElementById('save-quote-btn');
    if(co){
      co.disabled=false;co.style.cursor='pointer';
      if(!allDone){
        const n=models.filter(m=>!m.sliceResult).length;
        co.style.opacity='0.75';
        co.title=`ยังมี ${n} โมเดลที่ยังไม่ได้ประเมิน`;
      } else {
        co.style.opacity='1';co.title='';
      }
    }
    if(sq){sq.disabled=false;sq.style.opacity='1';sq.style.cursor='pointer';sq.style.color='var(--text)';}
  } else {
    bb.classList.add('bb-hidden');
    const co=document.getElementById('checkout-btn');
    const sq=document.getElementById('save-quote-btn');
    if(co){co.disabled=true;co.style.opacity='0.4';co.style.cursor='not-allowed';co.title='';}
    if(sq){sq.disabled=true;sq.style.opacity='0.4';sq.style.cursor='not-allowed';sq.style.color='var(--muted)';}
  }
}

function renderModelsList(){
  const list=document.getElementById('mp-list');
  const count=document.getElementById('mp-count');
  if(!list) return;
  count.textContent=models.length>0?`${models.length} ชิ้น`:''  ;
  list.innerHTML=models.map(m=>{
    const p=calcModelPrice(m);
    const badge=m.sliceResult
      ?`<span class="mp-tag mp-tag-ok">฿${p}</span>`
      :`<span class="mp-tag mp-tag-muted">ยังไม่คำนวณ</span>`;
    const dim=isSlicing&&!m.active;
    return `<div class="mp-card${m.active?' active':''}" onclick="${dim?'':`setActiveModel('${m.id}')`}" style="${dim?'opacity:.55;cursor:not-allowed':''}">
      <div class="mp-card-top">
        <div class="mp-thumb"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M12 2L2 7l10 5 10-5-10-5z"/><path d="M2 12l10 5 10-5"/></svg></div>
        <div class="mp-info">
          <div class="mp-name" title="${esc(m.name)}">${esc(m.name)}</div>
          <div class="mp-size">${esc(String(m.id===activeModelId?`${S.x.toFixed(1)} × ${S.y.toFixed(1)} × ${S.z.toFixed(1)} mm`:m.size||'—').replace(/ × /g,'×').replace(/ ?mm$/,''))} <small style="opacity:.7">มม.</small></div>
          <div class="mp-cfg">${(m.settings?.matName||S.matName)} ${(m.settings?.color||S.color)} ${(m.settings?.infill||S.infill)}% ${(m.settings?.layerVal||S.layerVal)}mm</div>
        </div>
        <button class="mp-del" onclick="event.stopPropagation();removeModel('${m.id}')">✕</button>
      </div>
      <div class="mp-tags">
        <span class="mp-tag mp-tag-${(m.settings?.tech||S.tech)==='fdm'?'fdm':'sla'}">${(m.settings?.tech||S.tech).toUpperCase()}</span>
        ${m.nonManifold?'<span class="mp-tag mp-tag-warn" title="โมเดลอาจมีรูหรือผิวไม่ปิด">⚠ โมเดลอาจไม่สมบูรณ์</span>':''}
        ${m.converting?'<span class="mp-tag mp-tag-info"><i class="ic ic-settings" aria-hidden="true"></i> กำลังเตรียมโมเดล</span>':''}
        ${m.noPreview?'<span class="mp-tag mp-tag-muted" title="ไม่มีพรีวิว แต่คำนวณราคาได้">ไม่มีพรีวิว</span>':''}
        ${m.convertError?'<span class="mp-tag mp-tag-warn">⚠ เปิดไฟล์ไม่ได้</span>':''}
        ${m.uploading?'<span class="mp-tag mp-tag-info"><i class="ic ic-upload" aria-hidden="true"></i> กำลังอัปโหลด</span>':''}
        ${m.fileUrl&&!m.uploading?'<span class="mp-tag mp-tag-ok"><i class="ic ic-cloud" aria-hidden="true"></i> บันทึกแล้ว</span>':''}
        ${badge}
        <div class="mp-qty" onclick="event.stopPropagation()">
          <button class="mp-qty-btn" onclick="changeQty('${m.id}',-1)">−</button>
          <span class="mp-qty-num">${m.qty}</span>
          <button class="mp-qty-btn" onclick="changeQty('${m.id}',1)">+</button>
        </div>
      </div>
    </div>`;
  }).join('');
  recalcTotal();
}

document.getElementById('file-input-multi').addEventListener('change',e=>{addModels(e.target.files);e.target.value='';});
const mpAdd=document.getElementById('mp-add-btn');
if(mpAdd){
  mpAdd.addEventListener('dragover',e=>e.preventDefault());
  mpAdd.addEventListener('drop',e=>{e.preventDefault();addModels(e.dataTransfer.files);});
  // drag and drop บนพื้นที่ viewer ทั้งหมด
  const uploadArea=document.getElementById('upload-area');
  if(uploadArea){
    uploadArea.addEventListener('dragover',e=>{e.preventDefault();uploadArea.querySelector('.upload-drop-box').style.borderColor='var(--orange)';});
    uploadArea.addEventListener('dragleave',e=>{uploadArea.querySelector('.upload-drop-box').style.borderColor='';});
    uploadArea.addEventListener('drop',e=>{e.preventDefault();uploadArea.querySelector('.upload-drop-box').style.borderColor='';addModels(e.dataTransfer.files);});
  }
  // drag and drop บน viewer canvas (หลังอัปโหลดไฟล์แรกแล้ว)
  const viewerWrap=document.getElementById('viewer-wrap')||document.querySelector('.viewer');
  if(viewerWrap){
    viewerWrap.addEventListener('dragover',e=>e.preventDefault());
    viewerWrap.addEventListener('drop',e=>{e.preventDefault();addModels(e.dataTransfer.files);});
  }
}



/* ============ HERO 3D (หน้าแรก, จอใหญ่เท่านั้น): แจกันเกลียวกำลัง "พิมพ์" ทีละชั้น ============ */
(function heroPrint(){
  const cv=document.getElementById('hero-3d');
  if(!cv||!window.THREE) return;
  const mq=window.matchMedia('(min-width:1024px)'), rm=window.matchMedia('(prefers-reduced-motion: reduce)');
  let r,sc,cam,mesh,nozzle,clip,raf=0,started=false,t0=0;
  function build(){
    r=new THREE.WebGLRenderer({canvas:cv,antialias:true,alpha:true});
    r.setPixelRatio(Math.min(devicePixelRatio,1.75)); r.localClippingEnabled=true;
    sc=new THREE.Scene(); cam=new THREE.PerspectiveCamera(32,1,1,2000); cam.position.set(0,105,300); cam.lookAt(0,40,0);
    sc.add(new THREE.HemisphereLight(0xf3efff,0xd9d2ea,.7));
    const k=new THREE.DirectionalLight(0xffffff,.9);k.position.set(80,140,120);sc.add(k);
    const rim=new THREE.DirectionalLight(isOrange()?0xff7a33:0xA78BFA,.6);rim.position.set(-120,60,-80);sc.add(rim);
    window._heroTheme=o=>{mesh&&mesh.material.color.setHex(o?0xE8530A:0x8B5CF6);rim.color.setHex(o?0xff7a33:0xA78BFA);};
    // แจกันเกลียว 5 แฉก (แบบงาน spiral vase) — สร้าง geometry เอง
    const H=110,SEG=160,LAY=110,pos=[],idx=[];
    for(let j=0;j<=LAY;j++){const y=j/LAY*H,t=j/LAY;
      const base=26+14*Math.sin(t*Math.PI*1.1)+6*t, amp=5+3*Math.sin(t*Math.PI);
      for(let i=0;i<=SEG;i++){const th=i/SEG*Math.PI*2;
        const rr=base+amp*Math.cos(5*th+t*4.2)+((j%2)?.35:0); // ร่องเลเยอร์บาง ๆ
        pos.push(rr*Math.cos(th),y,rr*Math.sin(th));}}
    for(let j=0;j<LAY;j++)for(let i=0;i<SEG;i++){const a=j*(SEG+1)+i,b=a+SEG+1;idx.push(a,b,a+1,b,b+1,a+1);}
    const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));g.setIndex(idx);g.computeVertexNormals();
    clip=new THREE.Plane(new THREE.Vector3(0,-1,0),0);
    mesh=new THREE.Mesh(g,new THREE.MeshStandardMaterial({color:isOrange()?0xE8530A:0x8B5CF6,roughness:.55,metalness:.05,side:THREE.DoubleSide,clippingPlanes:[clip]}));
    sc.add(mesh);
    const plate=new THREE.Mesh(new THREE.CylinderGeometry(78,78,3,64),new THREE.MeshStandardMaterial({color:0x22222a,roughness:.9}));plate.position.y=-1.6;sc.add(plate);
    const grid=new THREE.PolarGridHelper(76,12,6,64,0x3a3a46,0x2c2c36);grid.position.y=.1;sc.add(grid);
    nozzle=new THREE.Mesh(new THREE.ConeGeometry(5,12,24),new THREE.MeshStandardMaterial({color:0xd8d8e0,metalness:.6,roughness:.3}));nozzle.rotation.x=Math.PI;sc.add(nozzle);
  }
  function size(){const w=cv.clientWidth,h=cv.clientHeight;if(!w||!h)return;r.setSize(w,h,false);cam.aspect=w/h;cam.updateProjectionMatrix();}
  function frame(now){
    raf=requestAnimationFrame(frame);
    if(document.hidden||!document.getElementById('pg-landing').classList.contains('on')) return;
    const t=((now-t0)/1000)%11, H=110;
    const prog=Math.min(1,t/6.5);                     // พิมพ์ 6.5 วิ แล้วโชว์ชิ้นงาน
    const h=prog<1?prog*H:H+5;
    clip.constant=h;
    const ang=now/1000*1.6;
    nozzle.visible=prog<1; nozzle.position.set(Math.cos(ang*3)*30,h+7,Math.sin(ang*3)*30);
    mesh.rotation.y=now/1000*.35;
    r.render(sc,cam);
  }
  function start(){ if(started||!mq.matches||rm.matches) return; started=true; try{ build(); }catch(e){ console.warn('hero 3D off',e); cv.style.display='none'; return; } size(); t0=performance.now(); raf=requestAnimationFrame(frame); }
  function stop(){ cancelAnimationFrame(raf); }
  window.addEventListener('resize',()=>{ if(started) size(); else start(); });
  mq.addEventListener?.('change',()=>{ if(mq.matches) start(); });
  try{ start(); }catch(e){ console.warn('[hero3d]',e); cv.style.display='none'; }
})();


/* ============ สลับธีมสี: ม่วง (Orca Lab, ค่าเริ่มต้น) / ส้ม (สีเดิม) ============ */
function isOrange(){return document.documentElement.getAttribute('data-theme')==='orange';}
let _viewerPlate=null;
function applyViewerTheme(){
  if(typeof renderer==='undefined'||!renderer||typeof scene==='undefined'||!scene) return;
  const o=isOrange();
  renderer.setClearColor(o?0x0a0a0c:0xf1eff7,1);
  if(_viewerPlate){scene.remove(_viewerPlate);_viewerPlate.geometry.dispose();}
  _viewerPlate=o?new THREE.GridHelper(250,25,0x4a4a58,0x26262e):new THREE.GridHelper(250,25,0xb8b0cc,0xdcd7e8);
  _viewerPlate.material.transparent=true;_viewerPlate.material.opacity=.55;scene.add(_viewerPlate);
  if(window._heroTheme) window._heroTheme(o);
}
function syncThemeUI(){
  const o=isOrange();
  document.querySelectorAll('.tt-label').forEach(el=>el.textContent=o?'ม่วง':'ส้ม');
  const m=document.querySelector('meta[name="theme-color"]'); if(m) m.setAttribute('content',o?'#0d0d0f':'#ffffff');
}
function toggleTheme(){
  const o=!isOrange();
  if(o) document.documentElement.setAttribute('data-theme','orange'); else document.documentElement.removeAttribute('data-theme');
  try{localStorage.setItem('orca_theme',o?'orange':'purple');}catch(e){}
  syncThemeUI(); applyViewerTheme(); if(window._heroTheme) window._heroTheme(o);
  document.getElementById('user-menu')?.classList.remove('on');
}
syncThemeUI();


/* ============ ปุ่ม "ดูวิธีใช้": เลื่อนลงแบบนุ่มนวลด้วยโค้ดเอง (ไม่พึ่ง smooth scroll ของเบราว์เซอร์) ============ */
function scrollToSection(id){
  const el=document.getElementById(id); if(!el) return;
  const se=document.scrollingElement||document.documentElement;
  const navH=(document.querySelector('.nav')?.offsetHeight)||0;
  const target=Math.max(0,el.getBoundingClientRect().top+se.scrollTop-navH);
  const start=se.scrollTop, dist=target-start;
  const jump=()=>{ document.documentElement.style.scrollBehavior='auto'; se.scrollTop=target; window.scrollTo(0,target); document.documentElement.style.scrollBehavior=''; };
  if(Math.abs(dist)<2||matchMedia('(prefers-reduced-motion: reduce)').matches){ jump(); return; }
  document.documentElement.style.scrollBehavior='auto';
  const t0=performance.now(), dur=550; let done=false;
  const step=now=>{ if(done) return; const k=Math.min(1,(now-t0)/dur), e=k<.5?2*k*k:1-Math.pow(-2*k+2,2)/2;
    se.scrollTop=start+dist*e; if(k<1) requestAnimationFrame(step); else { done=true; document.documentElement.style.scrollBehavior=''; } };
  requestAnimationFrame(step);
  setTimeout(()=>{ if(!done){ done=true; jump(); } },dur+250); // กันกรณีเบราว์เซอร์ไม่วาดเฟรม
}
document.getElementById('hero-how-btn')?.addEventListener('click',e=>{e.preventDefault();scrollToSection('how-section');});
// ลิงก์ในหน้า (#id) ทุกอัน เช่นใน footer ใช้การเลื่อนแบบเดียวกับปุ่มดูวิธีใช้ — หยุดพอดีใต้แถบเมนู
document.addEventListener('click',e=>{
  const a=e.target.closest('a[href^="#"]'); if(!a||a.classList.contains('skip-link')) return;
  const id=a.getAttribute('href').slice(1); if(!id||!document.getElementById(id)) return;
  e.preventDefault(); scrollToSection(id);
});
