/* KelasCerdas — Panel Guru. Application logic kept separate from page markup. */

(() => {
'use strict';
const $=id=>document.getElementById(id);let loginCards=[],selectedLoginStudentIds=new Set(),schoolProfile=null,loginActivityTypes=[],editingActivityTypeId=null;const cfg=window.KELASCERDAS_CONFIG||{};let db=null,user=null,classes=[],students=[],quizzes=[],assignments=[],submissions=[],draftQuestions=[emptyQuestion()],editingQuizId=null,editingAssignmentId=null,selectedQuestionIndices=new Set();
function renderSettings(){
 const schoolInput=$('school-profile-name');
 if(schoolInput)schoolInput.value=schoolProfile?.school_name||'';
 const schoolDisplay=$('login-card-school-display');
 if(schoolDisplay)schoolDisplay.textContent=schoolProfile?.school_name?'Kop kartu: '+schoolProfile.school_name:'Nama sekolah belum diatur. Isi di menu Pengaturan.';
 const editSelect=$('activity-type-edit');
 const oldEdit=editingActivityTypeId||editSelect?.value||'';
 if(editSelect){
  editSelect.innerHTML='<option value="">＋ Buat jenis kegiatan baru</option>'+loginActivityTypes.map(t=>`<option value="${t.id}">${esc(t.activity_name)} · ${esc(t.session_label)}</option>`).join('');
  if(loginActivityTypes.some(t=>t.id===oldEdit))editSelect.value=oldEdit;
 }
 const cardSelect=$('login-card-activity-type');
 const oldCard=cardSelect?.value||'';
 if(cardSelect){
  cardSelect.innerHTML='<option value="">Pilih jenis kegiatan</option>'+loginActivityTypes.map(t=>`<option value="${t.id}">${esc(t.activity_name)} · ${esc(t.session_label)}</option>`).join('');
  if(loginActivityTypes.some(t=>t.id===oldCard))cardSelect.value=oldCard;
  else if(loginActivityTypes.length===1)cardSelect.value=loginActivityTypes[0].id;
 }
 const activity=loginActivityTypes.find(t=>t.id===editSelect?.value);
 $('delete-activity-type').disabled=!activity;
}
function loadActivityTypeForm(){
 editingActivityTypeId=$('activity-type-edit').value||null;
 const activity=loginActivityTypes.find(t=>t.id===editingActivityTypeId);
 $('activity-type-name').value=activity?.activity_name||'';
 $('activity-type-password').value=activity?.event_password||'';
 $('activity-type-session').value=activity?.session_label||'Sesi 1';
 $('delete-activity-type').disabled=!activity;
 $('activity-type-status').textContent=activity?'Mengubah jenis kegiatan yang tersimpan.':'Siap membuat jenis kegiatan baru.';
}
async function saveSchoolProfile(e){
 e.preventDefault();
 const school_name=$('school-profile-name').value.trim();
 if(school_name.length<2)return toast('Nama sekolah minimal 2 karakter.');
 try{
  const {data,error}=await db.from('school_profiles').upsert({owner_id:user.id,school_name,updated_at:new Date().toISOString()},{onConflict:'owner_id'}).select().single();
  if(error)throw error;
  schoolProfile=data;loginCards=[];renderSettings();renderLoginCards();
  $('school-profile-status').textContent='Data sekolah berhasil disimpan. Nama ini digunakan sebagai kop kartu.';
  toast('Data sekolah tersimpan.');
 }catch(err){toast('Gagal menyimpan data sekolah: '+err.message)}
}
async function saveLoginActivityType(e){
 e.preventDefault();
 const activity_name=$('activity-type-name').value.trim();
 const event_password=$('activity-type-password').value.trim();
 const session_label=$('activity-type-session').value.trim();
 if(activity_name.length<2||!event_password||!session_label)return toast('Lengkapi nama kegiatan, password, dan sesi.');
 try{
  const editingId=$('activity-type-edit').value||editingActivityTypeId;
  let result;
  if(editingId){
   result=await db.from('login_card_activity_types').update({activity_name,event_password,session_label,updated_at:new Date().toISOString()}).eq('id',editingId).eq('owner_id',user.id).select().single();
  }else{
   result=await db.from('login_card_activity_types').insert({owner_id:user.id,activity_name,event_password,session_label}).select().single();
  }
  if(result.error)throw result.error;
  editingActivityTypeId=result.data.id;loginCards=[];
  await loadAll();
  $('activity-type-edit').value=result.data.id;$('login-card-activity-type').value=result.data.id;
  loadActivityTypeForm();
  $('activity-type-status').textContent='Nama kegiatan, password, dan sesi berhasil disimpan.';
  toast('Jenis kegiatan tersimpan.');
 }catch(err){
  const message=String(err.message||'');
  toast(message.toLowerCase().includes('duplicate')?'Nama kegiatan tersebut sudah tersimpan. Pilih data lama untuk mengubahnya.':'Gagal menyimpan jenis kegiatan: '+message);
 }
}
async function deleteLoginActivityType(){
 const id=$('activity-type-edit').value;if(!id)return;
 const activity=loginActivityTypes.find(t=>t.id===id);if(!activity)return;
 if(!window.confirm('Hapus jenis kegiatan "'+activity.activity_name+'"? Pengaturan password dan sesi kegiatan ini akan dihapus.'))return;
 try{
  const {error}=await db.from('login_card_activity_types').delete().eq('id',id).eq('owner_id',user.id);
  if(error)throw error;
  editingActivityTypeId=null;await loadAll();
  $('activity-type-form').reset();$('activity-type-session').value='Sesi 1';loadActivityTypeForm();
  toast('Jenis kegiatan berhasil dihapus.');
 }catch(err){toast('Gagal menghapus jenis kegiatan: '+err.message)}
}
function renderLoginStudentPicker(){
 const classSelect=$('login-card-class'),list=$('login-card-student-list');
 if(!classSelect||!list)return;
 const old=classSelect.value;
 classSelect.innerHTML='<option value="">Pilih kelas</option>'+classes.map(c=>`<option value="${c.id}">${esc(c.name)}</option>`).join('');
 if(classes.some(c=>c.id===old))classSelect.value=old;
 if(!classSelect.value&&classes.length===1)classSelect.value=classes[0].id;
 const classId=classSelect.value;
 if(!classId){list.innerHTML='<div class="empty">Pilih kelas untuk memuat daftar siswa.</div>';$('login-card-select-all').checked=false;return}
 const selected=students.filter(s=>s.class_id===classId);
 if(!selected.length){list.innerHTML='<div class="empty">Belum ada siswa pada kelas ini.</div>';$('login-card-select-all').checked=false;return}
 list.innerHTML=selected.map(student=>{
  const hasNis=Boolean(String(student.nis||'').trim());
  const checked=selectedLoginStudentIds.has(student.id);
  return `<label class="setting-switch login-student-choice" style="margin:0">
   <span class="switch-copy"><strong>${esc(student.name)}</strong><small>${hasNis?'Username/NIS: '+esc(student.nis):'NIS belum diisi · Lengkapi di menu Kelas & siswa'}</small></span>
   <span class="switch-control"><input class="slide-toggle" type="checkbox" role="switch" data-login-student="${student.id}" aria-label="Pilih ${esc(student.name)}" ${checked&&hasNis?'checked':''} ${hasNis?'':'disabled'}><span class="switch-track"></span></span>
  </label>`;
 }).join('');
 list.querySelectorAll('[data-login-student]').forEach(input=>input.addEventListener('change',()=>{
  const id=input.dataset.loginStudent;
  if(input.checked)selectedLoginStudentIds.add(id);else selectedLoginStudentIds.delete(id);
  syncLoginSelectAll();
 }));
 syncLoginSelectAll();
}
function syncLoginSelectAll(){
 const classId=$('login-card-class')?.value;
 const eligible=students.filter(s=>s.class_id===classId&&String(s.nis||'').trim());
 $('login-card-select-all').checked=eligible.length>0&&eligible.every(s=>selectedLoginStudentIds.has(s.id));
}
function selectAllLoginStudents(checked){
 const classId=$('login-card-class').value;
 const eligible=students.filter(s=>s.class_id===classId&&String(s.nis||'').trim());
 eligible.forEach(s=>{if(checked)selectedLoginStudentIds.add(s.id);else selectedLoginStudentIds.delete(s.id)});
 renderLoginStudentPicker();
}
function generateLoginCards(){
 if(!schoolProfile?.school_name)return toast('Isi dan simpan nama sekolah terlebih dahulu di menu Pengaturan.');
 const activity=loginActivityTypes.find(t=>t.id===$('login-card-activity-type').value);
 if(!activity)return toast('Pilih jenis kegiatan terlebih dahulu. Atur di menu Pengaturan jika belum tersedia.');
 const classId=$('login-card-class').value;
 if(!classId)return toast('Pilih kelas peserta terlebih dahulu.');
 const chosen=students.filter(s=>s.class_id===classId&&selectedLoginStudentIds.has(s.id));
 if(!chosen.length)return toast('Pilih minimal satu siswa yang akan dibuatkan kartu.');
 const missing=chosen.filter(s=>!String(s.nis||'').trim());
 if(missing.length)return toast('Lengkapi Username/NIS untuk: '+missing.map(s=>s.name).join(', '));
 loginCards=chosen.map(s=>({schoolName:schoolProfile.school_name,activityName:activity.activity_name,name:s.name,username:String(s.nis).trim(),password:activity.event_password,session:activity.session_label}));
 $('login-card-status').textContent=loginCards.length+' kartu dibuat dari database siswa. Nama kegiatan, password, dan sesi diambil dari pengaturan kegiatan.';
 renderLoginCards();toast(loginCards.length+' kartu login siap dicetak.');
}
function renderLoginCards(){
 const grid=$('login-card-preview'),count=loginCards.length;
 $('login-card-count').textContent=count?count+' kartu siap dicetak.':'Belum ada kartu yang dibuat.';
 $('print-login-cards').disabled=count===0;$('clear-login-cards').disabled=count===0;
 if(!count){grid.innerHTML='<div class="empty">Pilih kelas, jenis kegiatan, dan siswa terlebih dahulu.</div>';return}
 grid.innerHTML='<div class="login-card-grid">'+loginCards.map((item,i)=>`
  <article class="login-ticket">
   <header class="login-ticket-head"><span class="login-ticket-label">KARTU LOGIN</span><strong class="login-ticket-kop">${esc(item.schoolName)}</strong><span class="login-ticket-event">${esc(item.activityName)}</span></header>
   <div class="login-ticket-fields">
    <div class="login-ticket-row"><span class="login-ticket-key">Nama Peserta</span><span class="login-ticket-colon">:</span><strong class="login-ticket-value">${esc(item.name)}</strong></div>
    <div class="login-ticket-row"><span class="login-ticket-key">Username / NIS</span><span class="login-ticket-colon">:</span><strong class="login-ticket-value">${esc(item.username)}</strong></div>
    <div class="login-ticket-row"><span class="login-ticket-key">Password</span><span class="login-ticket-colon">:</span><strong class="login-ticket-value">${esc(item.password)}</strong></div>
    <div class="login-ticket-row"><span class="login-ticket-key">Sesi</span><span class="login-ticket-colon">:</span><strong class="login-ticket-value"><span class="login-ticket-session">${esc(item.session)}</span></strong></div>
   </div>
   <button type="button" class="mini login-card-remove" data-remove-login-card="${i}">Hapus kartu ini</button>
  </article>`).join('')+'</div>';
 grid.querySelectorAll('[data-remove-login-card]').forEach(button=>button.addEventListener('click',()=>{
  const i=Number(button.dataset.removeLoginCard);if(!Number.isInteger(i)||i<0||i>=loginCards.length)return;
  loginCards.splice(i,1);renderLoginCards();
 }));
}
function clearLoginCards(){
 if(!loginCards.length)return;
 if(!window.confirm('Kosongkan semua kartu yang sedang dibuat?'))return;
 loginCards=[];renderLoginCards();$('login-card-status').textContent='Pratinjau kartu dikosongkan.';
}
function emptyQuestion(){return{text:'',answer_type:'choice',answers:['','','',''],correct:0,correct_text:'',seconds:30,points:1,learning_target:'',explanation:''}}
function toast(msg){const el=$('toast');el.textContent=msg;el.classList.remove('hidden');clearTimeout(toast.timer);toast.timer=setTimeout(()=>el.classList.add('hidden'),3600)}
function esc(s){return String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
function dateText(v){if(!v)return'—';const d=new Date(v);return Number.isNaN(d.getTime())?'—':d.toLocaleString('id-ID',{dateStyle:'medium',timeStyle:'short'})}
function isConfigured(){return cfg.supabaseUrl&&cfg.supabaseAnonKey&&!cfg.supabaseUrl.includes('PROJECT-ANDA')&&!cfg.supabaseAnonKey.includes('TEMPEL_')&&window.supabase}
function setAuthMessage(text,type=''){const el=$('auth-message');el.className=type||'auth-note';el.textContent=text}
function setPage(key){document.querySelectorAll('.tab').forEach(b=>b.classList.toggle('active',b.dataset.tab===key));document.querySelectorAll('.page').forEach(p=>p.classList.toggle('active',p.id==='page-'+key));if(key==='results')loadResults();if(key==='library')renderQuizzes();if(key==='drive')refreshDriveStatus(true)}
function randomCode(){const chars='ABCDEFGHJKLMNPQRSTUVWXYZ23456789';let s='';const bytes=new Uint8Array(6);crypto.getRandomValues(bytes);for(let i=0;i<6;i++)s+=chars[bytes[i]%chars.length];return s}
function shareUrl(a){const u=new URL('student.html',window.location.href);u.searchParams.set('code',a.code);return u.href}
async function init(){if(!isConfigured()){setAuthMessage('Konfigurasi belum diisi. Buka file config.js, lalu masukkan Supabase Project URL dan anon/public key. Ikuti README sebelum login.','error');$('login-form').querySelector('button').disabled=true;return}db=window.supabase.createClient(cfg.supabaseUrl,cfg.supabaseAnonKey);const {data,error}=await db.auth.getSession();if(error){setAuthMessage(error.message,'error');return}if(data.session){user=data.session.user;await showApp()}db.auth.onAuthStateChange((_event,session)=>{setTimeout(async()=>{user=session?.user||null;if(user)await showApp();else showLogin()},0)})}
function showLogin(){$('app-panel').classList.add('hidden');$('auth-panel').classList.remove('hidden');$('login-form').querySelector('button').disabled=!isConfigured()}
async function showApp(){$('auth-panel').classList.add('hidden');$('app-panel').classList.remove('hidden');$('logged-email').textContent=user?.email||'Guru';await loadAll();await refreshDriveStatus(true);const driveResult=new URLSearchParams(window.location.search).get('google_drive');if(driveResult){window.history.replaceState({},document.title,window.location.pathname);toast(driveResult==='connected'?'Google Drive berhasil dihubungkan.':'Sambungan Google Drive belum berhasil. Periksa kembali dan coba lagi.')}}
async function login(e){e.preventDefault();if(!db)return;setAuthMessage('Memeriksa akun guru…');const email=$('email').value.trim(),password=$('password').value;const {error}=await db.auth.signInWithPassword({email,password});if(error){setAuthMessage('Gagal masuk: '+error.message,'error');return}setAuthMessage('Berhasil masuk.','success')}
async function logout(){if(db)await db.auth.signOut();user=null;showLogin();setAuthMessage('Anda sudah keluar.','success')}
async function loadAll(){try{const results=await Promise.all([db.from('classes').select('*').order('created_at',{ascending:false}),db.from('students').select('*').order('name'),db.from('quizzes').select('id,title,subject,grade,questions,created_at,updated_at').order('updated_at',{ascending:false}),db.from('assignments').select('*').order('created_at',{ascending:false}),db.from('school_profiles').select('*').eq('owner_id',user.id).maybeSingle(),db.from('login_card_activity_types').select('*').eq('owner_id',user.id).order('activity_name')]);for(const r of results)if(r.error)throw r.error;classes=results[0].data||[];students=results[1].data||[];quizzes=results[2].data||[];assignments=results[3].data||[];schoolProfile=results[4].data||null;loginActivityTypes=results[5].data||[];renderAll();}catch(e){toast('Gagal memuat data: '+e.message);console.error(e)}}
function renderAll(){ $('stat-quizzes').textContent=quizzes.length;$('stat-classes').textContent=classes.length;$('stat-students').textContent=students.length;renderClasses();renderStudents();renderQuizzes();renderAssignmentSelectors();renderAssignments();renderRecent();renderSettings();renderLoginStudentPicker();$('stat-submissions').textContent=submissions.length;}
function renderClasses(){
 const list=$('class-list');
 if(!classes.length){list.innerHTML='<div class="empty">Belum ada kelas. Buat kelas pada langkah pertama.</div>';return}
 list.innerHTML=classes.map(c=>`<div class="list-item"><div class="list-emoji">🏫</div><div class="list-body"><strong>${esc(c.name)}</strong><small>Kelas ${esc(c.grade||'—')} · Wali kelas: ${esc(c.teacher_name||'Belum ditentukan')}<br>${students.filter(s=>s.class_id===c.id).length} siswa terdaftar</small><div class="list-actions"><button class="mini" data-viewstudents="${c.id}">Siswa</button><button class="mini" data-editclass="${c.id}">Edit</button><button class="mini" data-deleteclass="${c.id}">Hapus</button></div></div></div>`).join('');
 list.querySelectorAll('[data-viewstudents]').forEach(b=>b.onclick=()=>{$('student-class').value=b.dataset.viewstudents;renderStudents();$('student-bulk-names').focus()});
 list.querySelectorAll('[data-editclass]').forEach(b=>b.onclick=()=>editClass(b.dataset.editclass));
 list.querySelectorAll('[data-deleteclass]').forEach(b=>b.onclick=()=>deleteClass(b.dataset.deleteclass));
}
function renderStudents(){
 const select=$('student-class'),old=select.value;
 select.innerHTML='<option value="">Pilih kelas</option>'+classes.map(c=>`<option value="${c.id}">${esc(c.name)}</option>`).join('');
 if(classes.some(c=>c.id===old))select.value=old;
 const cid=select.value||classes[0]?.id;if(!select.value&&cid)select.value=cid;
 const selected=students.filter(s=>s.class_id===cid);
 $('student-list').innerHTML=selected.length?selected.map(s=>`<div class="list-item"><div class="list-emoji">👧</div><div class="list-body"><strong>${esc(s.name)}</strong><small>${esc(classes.find(c=>c.id===s.class_id)?.name||'Kelas')} · Username/NIS: ${String(s.nis||'').trim()?esc(s.nis):'<span style="color:#f6c445">Belum diisi</span>'}</small><div class="list-actions"><button class="mini" data-editstudent="${s.id}">Edit nama / NIS</button><button class="mini" data-deletestudent="${s.id}">Hapus</button></div></div></div>`).join(''):'<div class="empty">Belum ada siswa untuk kelas ini.</div>';
 $('student-list').querySelectorAll('[data-editstudent]').forEach(b=>b.onclick=()=>editStudent(b.dataset.editstudent));
 $('student-list').querySelectorAll('[data-deletestudent]').forEach(b=>b.onclick=()=>deleteStudent(b.dataset.deletestudent));
}
function renderQuizzes(){
 const list=$('quiz-list');
 if(!quizzes.length){list.innerHTML='<div class="empty">Belum ada kuis tersimpan.</div>';return}
 list.innerHTML=quizzes.map(q=>`<div class="list-item"><div class="list-emoji">📘</div><div class="list-body"><strong>${esc(q.title)}</strong><small>${q.questions?.length||0} soal · ${esc(q.subject||'Mata pelajaran belum diisi')} · ${esc(q.grade||'Kelas fleksibel')}<br>Diperbarui ${dateText(q.updated_at)}</small><div class="list-actions"><button class="mini" data-usequiz="${q.id}">Pakai</button><button class="mini" data-editquiz="${q.id}">✏️ Edit soal</button><button class="mini" data-deletequiz="${q.id}">Hapus</button></div></div></div>`).join('');
 list.querySelectorAll('[data-usequiz]').forEach(b=>b.onclick=()=>{$('assignment-quiz').value=b.dataset.usequiz;$('assignment-title').value=quizzes.find(q=>q.id===b.dataset.usequiz)?.title||'';setPage('assignments');toast('Kuis dipilih untuk tugas.')});
 list.querySelectorAll('[data-editquiz]').forEach(b=>b.onclick=()=>editQuiz(b.dataset.editquiz));
 list.querySelectorAll('[data-deletequiz]').forEach(b=>b.onclick=()=>deleteQuiz(b.dataset.deletequiz));
}
function renderAssignmentSelectors(){
 const set=(id,items,label,old)=>{
  const el=$(id);
  const options=items.map(item=>{
   const name=id==='assignment-quiz'
    ? `${item.title} · ${Array.isArray(item.questions)?item.questions.length:0} soal`
    : (item.name||item.title);
   return `<option value="${item.id}">${esc(name)}</option>`;
  }).join('');
  el.innerHTML=`<option value="">${label}</option>`+options;
  if(items.some(i=>i.id===old))el.value=old;
 };
 const oc=$('assignment-class').value,oq=$('assignment-quiz').value;
 set('assignment-class',classes,'Pilih kelas',oc);
 set('assignment-quiz',quizzes,'Pilih kuis',oq);
}
function renderAssignments(){
 const list=$('assignment-list');
 if(!assignments.length){list.innerHTML='<div class="empty">Belum ada tugas. Buat kuis dan kelas terlebih dahulu.</div>';return}
 list.innerHTML=assignments.map(a=>{const url=shareUrl(a);return `<div class="list-item"><div class="list-emoji">${a.display_mode==='tka'?'🧾':'🎮'}</div><div class="list-body"><strong>${esc(a.title)}</strong><small>${esc(classes.find(c=>c.id===a.class_id)?.name||'Kelas')} · ${esc(quizzes.find(q=>q.id===a.quiz_id)?.title||'Kuis')} · ${Number(quizzes.find(q=>q.id===a.quiz_id)?.questions?.length)||0} soal<br>Mode ${a.display_mode==='tka'?'Simulasi TKA':'Standar'} · Tenggat: ${a.due_at?dateText(a.due_at):'Tanpa batas waktu'} · Hasil siswa: ${a.show_results===false?'Disembunyikan':'Ditampilkan'} · Kunci: ${a.show_correct_answers===false?'Disembunyikan':'Ditampilkan'} · Pembahasan: ${a.show_explanations===false?'Disembunyikan':'Ditampilkan'} · Ulang: ${a.allow_retry===true?'Diizinkan':'Tidak diizinkan'} · Status: ${a.is_active?'Aktif':'Diarsipkan'}</small><div class="mode-preview"><span class="badge ${a.display_mode==='tka'?'b-blue':'b-pink'}">${a.display_mode==='tka'?'SIMULASI TKA':'STANDAR'}</span><span class="badge b-yellow">Kode ${esc(a.code)}</span></div><a class="share-link" href="${esc(url)}" target="_blank" rel="noopener">${esc(url)}</a><div class="list-actions"><button class="mini" data-copy="${a.id}">📋 Salin tautan</button><button class="mini" data-copycode="${a.id}">Salin kode</button><button class="mini" data-editassignment="${a.id}">Edit</button><button class="mini" data-toggleassignment="${a.id}">${a.is_active?'Arsipkan':'Aktifkan'}</button><button class="mini" data-deleteassignment="${a.id}">Hapus</button></div></div></div>`}).join('');
 list.querySelectorAll('[data-copy]').forEach(b=>b.onclick=async()=>{const a=assignments.find(x=>x.id===b.dataset.copy);await copyText(shareUrl(a));toast('Tautan tugas disalin.')});
 list.querySelectorAll('[data-copycode]').forEach(b=>b.onclick=async()=>{const a=assignments.find(x=>x.id===b.dataset.copycode);await copyText(a.code);toast('Kode tugas disalin.')});
 list.querySelectorAll('[data-editassignment]').forEach(b=>b.onclick=()=>editAssignment(b.dataset.editassignment));
 list.querySelectorAll('[data-toggleassignment]').forEach(b=>b.onclick=()=>toggleAssignment(b.dataset.toggleassignment));
 list.querySelectorAll('[data-deleteassignment]').forEach(b=>b.onclick=()=>deleteAssignment(b.dataset.deleteassignment));
}
function renderRecent(){const list=$('recent-assignments');if(!assignments.length){list.innerHTML='<div class="empty">Belum ada tugas.</div>';return}list.innerHTML=assignments.slice(0,4).map(a=>`<div class="list-item"><div class="list-emoji">🔗</div><div class="list-body"><strong>${esc(a.title)}</strong><small>${esc(classes.find(c=>c.id===a.class_id)?.name||'Kelas')} · Kode: <b>${esc(a.code)}</b><br>Mode: ${a.display_mode==='tka'?'Simulasi TKA':'Standar'}</small></div><button class="mini" data-copy="${a.id}">Salin</button></div>`).join('');list.querySelectorAll('[data-copy]').forEach(b=>b.onclick=async()=>{const a=assignments.find(x=>x.id===b.dataset.copy);await copyText(shareUrl(a));toast('Tautan tugas disalin.')})}
async function copyText(s){try{await navigator.clipboard.writeText(s)}catch{const t=document.createElement('textarea');t.value=s;document.body.appendChild(t);t.select();document.execCommand('copy');t.remove()}}

const DRIVE_FUNCTION_URL=(cfg.supabaseUrl||'').replace(/\/$/,'')+'/functions/v1/google-drive-oauth';
async function callDriveFunction(action,payload={}){
  if(!db)throw new Error('Koneksi database belum siap.');
  const {data,error}=await db.auth.getSession();
  if(error)throw error;
  const token=data.session?.access_token;
  if(!token)throw new Error('Sesi guru tidak ditemukan. Silakan masuk ulang.');
  const response=await fetch(DRIVE_FUNCTION_URL,{
    method:'POST',
    headers:{'Content-Type':'application/json','Authorization':'Bearer '+token,'apikey':cfg.supabaseAnonKey},
    body:JSON.stringify({action,...payload})
  });
  const result=await response.json().catch(()=>({}));
  if(!response.ok)throw new Error(result.error||'Permintaan Google Drive gagal ('+response.status+').');
  return result;
}
async function refreshDriveStatus(silent=false){
  const status=$('drive-connection-status'),button=$('drive-connect-btn');
  if(!status||!button)return;
  status.textContent='Memeriksa status koneksi Google Drive…';
  try{
    const result=await callDriveFunction('status');
    if(result.connected){
      status.className='success';
      status.textContent='✅ Google Drive sudah terhubung. Akun dapat digunakan untuk penyimpanan berkas KelasCerdas.';
      button.textContent='🔄 Hubungkan ulang Google Drive';
    }else{
      status.className='notice';
      status.textContent='Belum terhubung. Hubungkan akun Google belajar.id untuk mulai menyiapkan penyimpanan.';
      button.textContent='🔗 Hubungkan Google Drive';
    }
  }catch(error){
    status.className='error';
    status.textContent=error.message||'Status koneksi belum dapat diperiksa.';
    if(!silent)toast('Status Google Drive belum dapat diperiksa.');
  }
}
async function connectGoogleDrive(){
  const button=$('drive-connect-btn');
  button.disabled=true;
  button.textContent='Menghubungkan…';
  try{
    const result=await callDriveFunction('start');
    const target=new URL(result.authorization_url);
    if(target.hostname!=='accounts.google.com')throw new Error('Alamat persetujuan Google tidak valid.');
    window.location.assign(target.href);
  }catch(error){
    toast(error.message||'Gagal memulai sambungan Google Drive.');
    button.disabled=false;
    button.textContent='🔗 Hubungkan Google Drive';
  }
}

async function createClass(e){
 e.preventDefault();
 const name=$('class-name').value.trim(),grade=$('class-grade').value,teacher_name=$('teacher-name').value.trim();
 if(!name)return toast('Isi nama kelas.');
 if(classes.some(c=>c.name.trim().toLocaleLowerCase('id-ID')===name.toLocaleLowerCase('id-ID')))return toast('Nama kelas tersebut sudah ada.');
 try{
  const {data,error}=await db.from('classes').insert({owner_id:user.id,name,grade,teacher_name}).select('id').single();
  if(error)throw error;
  $('class-form').reset();$('class-grade').value='3';
  await loadAll();
  $('student-class').value=data.id;renderStudents();
  $('student-bulk-names').focus();
  $('student-bulk-status').textContent='Kelas berhasil dibuat. Sekarang tempel nama siswa di kotak ini.';
  toast('Kelas berhasil dibuat. Silakan masukkan nama siswanya.');
 }catch(e){toast('Kelas belum berhasil disimpan: '+(e.message||'Periksa kembali data kelas.'))}
}
async function createStudent(e){
 e.preventDefault();
 const class_id=$('student-class').value;
 const input=$('student-bulk-names').value;
 if(!class_id)return toast('Pilih kelas tujuan terlebih dahulu.');
 const lines=input.split(/\\r?\\n/).map((raw,index)=>({raw:raw.trim(),line:index+1})).filter(x=>x.raw);
 if(!lines.length)return toast('Tempel atau ketik minimal satu nama siswa.');
 if(lines.length>200)return toast('Maksimal 200 nama sekali simpan. Bagi daftar menjadi beberapa bagian.');
 const existingNames=new Set(students.filter(s=>s.class_id===class_id).map(s=>s.name.trim().toLocaleLowerCase('id-ID')));
 const existingNis=new Set(students.map(s=>String(s.nis||'').trim().toLocaleLowerCase('id-ID')).filter(Boolean));
 const seenNames=new Set(),seenNis=new Set(),rows=[],errors=[];
 let skipped=0;
 for(const item of lines){
  const parts=item.raw.split(/\\t|\\s*\\|\\s*/,2);
  const name=String(parts[0]||'').replace(/^\\s*\\d{1,3}[.)]\\s*/,'').trim();
  const nis=String(parts[1]||'').trim();
  if(!name){errors.push('Baris '+item.line+': nama kosong.');continue}
  if(name.length>120){errors.push('Baris '+item.line+': nama terlalu panjang (maksimal 120 karakter).');continue}
  if(nis.length>32){errors.push('Baris '+item.line+': NIS maksimal 32 karakter.');continue}
  const normalizedName=name.toLocaleLowerCase('id-ID');
  if(existingNames.has(normalizedName)||seenNames.has(normalizedName)){skipped++;continue}
  if(nis){
   const normalizedNis=nis.toLocaleLowerCase('id-ID');
   if(existingNis.has(normalizedNis)||seenNis.has(normalizedNis)){errors.push('Baris '+item.line+': NIS '+nis+' sudah digunakan.');continue}
   seenNis.add(normalizedNis);
  }
  seenNames.add(normalizedName);
  rows.push({owner_id:user.id,class_id,name,nis});
 }
 const status=$('student-bulk-status');
 if(errors.length){
  status.className='error';status.textContent=errors.slice(0,5).join(' ')+(errors.length>5?' Dan '+(errors.length-5)+' kesalahan lainnya.':'');
  toast('Periksa daftar siswa. Ada '+errors.length+' baris yang perlu diperbaiki.');return;
 }
 if(!rows.length){
  status.className='notice';status.textContent='Tidak ada nama baru. '+skipped+' nama sudah terdaftar di kelas ini.';
  toast('Semua nama pada daftar sudah terdaftar.');return;
 }
 const button=$('student-form').querySelector('button[type="submit"]');
 const oldLabel=button.textContent;button.disabled=true;button.textContent='Menyimpan '+rows.length+' siswa…';
 status.className='notice';status.textContent='Menyimpan daftar siswa ke database…';
 try{
  const {error}=await db.from('students').insert(rows);
  if(error)throw error;
  $('student-bulk-names').value='';
  $('student-bulk-count').textContent='0 nama';
  await loadAll();
  $('student-class').value=class_id;renderStudents();
  status.className='success';
  status.textContent=rows.length+' siswa berhasil ditambahkan.'+(skipped?' '+skipped+' nama yang sudah ada dilewati.':'');
  toast(rows.length+' siswa berhasil ditambahkan ke kelas.');
 }catch(error){
  status.className='error';
  status.textContent='Data belum tersimpan. '+(error.message||'Periksa jaringan, lalu coba lagi.');
  toast('Gagal menyimpan daftar siswa.');
 }finally{button.disabled=false;button.textContent=oldLabel}
}
async function editStudent(id){
 const student=students.find(x=>x.id===id);if(!student)return;
 const name=window.prompt('Ubah nama lengkap siswa:',student.name);if(name===null)return;
 const clean=name.trim();if(!clean||clean.length>120)return toast('Nama harus 1–120 karakter.');
 const nisRaw=window.prompt('Username / NIS siswa:',student.nis||'');if(nisRaw===null)return;
 const nis=nisRaw.trim();
 if(nis.length>32)return toast('Username/NIS maksimal 32 karakter.');
 if(nis&&students.some(x=>x.id!==id&&String(x.nis||'').trim().toLowerCase()===nis.toLowerCase()))return toast('Username/NIS tersebut sudah digunakan siswa lain.');
 const classOptions=classes.map((c,i)=>(i+1)+'. '+c.name).join('\n');
 const currentIndex=classes.findIndex(c=>c.id===student.class_id);
 const choice=window.prompt('Pilih nomor kelas untuk siswa ini:\n'+classOptions+'\\nKosongkan untuk tetap di kelas sekarang.',String(currentIndex+1));
 if(choice===null)return;
 let class_id=student.class_id;
 if(choice.trim()){const n=Number(choice);if(!Number.isInteger(n)||n<1||n>classes.length)return toast('Nomor kelas tidak valid.');class_id=classes[n-1].id;}
 if(students.some(x=>x.id!==id&&x.class_id===class_id&&x.name.toLocaleLowerCase('id-ID')===clean.toLocaleLowerCase('id-ID')))return toast('Nama tersebut sudah terdaftar di kelas tujuan.');
 try{const {error}=await db.from('students').update({name:clean,nis,class_id}).eq('id',id).eq('owner_id',user.id);if(error)throw error;await loadAll();toast('Nama dan Username/NIS siswa berhasil diperbarui.')}catch(e){toast('Gagal mengubah siswa: '+e.message)}
}
async function deleteStudent(id){
 const s=students.find(x=>x.id===id);if(!s)return;
 if(!window.confirm('Hapus siswa "'+s.name+'" dari daftar kelas? Hasil pengerjaan yang sudah tersimpan tidak ikut dihapus.'))return;
 try{const {error}=await db.from('students').delete().eq('id',id).eq('owner_id',user.id);if(error)throw error;await loadAll();toast('Siswa berhasil dihapus dari daftar.')}catch(e){toast('Gagal menghapus siswa: '+e.message)}
}
async function editClass(id){
 const c=classes.find(x=>x.id===id);if(!c)return;
 const name=window.prompt('Nama kelas:',c.name);if(name===null)return;
 const grade=window.prompt('Tingkat kelas (1–6):',c.grade||'');if(grade===null)return;
 const teacher_name=window.prompt('Nama guru / wali kelas:',c.teacher_name||'');if(teacher_name===null)return;
 if(!name.trim()||name.trim().length>100)return toast('Nama kelas harus 1–100 karakter.');
 if(!['1','2','3','4','5','6'].includes(grade.trim()))return toast('Tingkat kelas harus 1 sampai 6.');
 try{const {error}=await db.from('classes').update({name:name.trim(),grade:grade.trim(),teacher_name:teacher_name.trim()}).eq('id',id).eq('owner_id',user.id);if(error)throw error;await loadAll();toast('Data kelas berhasil diperbarui.')}catch(e){toast('Gagal mengubah kelas: '+e.message)}
}
async function deleteClass(id){
 const c=classes.find(x=>x.id===id);if(!c)return;
 if(assignments.some(a=>a.class_id===id))return toast('Kelas ini masih dipakai oleh tugas/PR. Arsipkan atau hapus tugas terkait terlebih dahulu agar riwayat tidak hilang.');
 const n=students.filter(s=>s.class_id===id).length;
 if(!window.confirm('Hapus kelas "'+c.name+'" beserta '+n+' data siswa di dalamnya? Tindakan ini tidak dapat dibatalkan.'))return;
 try{const {error}=await db.from('classes').delete().eq('id',id).eq('owner_id',user.id);if(error)throw error;await loadAll();toast('Kelas dan daftar siswanya berhasil dihapus.')}catch(e){toast('Gagal menghapus kelas: '+e.message)}
}
function collectDraft(){
 return [...$('question-editor').querySelectorAll('[data-qindex]')].map(card=>{
  const answer_type=card.querySelector('[data-answer-type]').value==='text'?'text':'choice';
  return {text:card.querySelector('[data-qtext]').value.trim(),answer_type,
   answers:answer_type==='choice'?[...card.querySelectorAll('[data-answer]')].map(i=>i.value.trim()):[],
   correct:Number(card.querySelector('input[type=radio]:checked')?.value??0),
   correct_text:(card.querySelector('[data-correct-text]')?.value||'').trim(),
   seconds:Number(card.querySelector('[data-seconds]')?.value||30),
   points:Number(card.querySelector('[data-points]')?.value||1),
   learning_target:(card.querySelector('[data-learning-target]')?.value||'').trim(),
   explanation:(card.querySelector('[data-explanation]')?.value||'').trim()};
 });
}
function updateBulkSelectionUI(){
 const total=draftQuestions.length,selected=selectedQuestionIndices.size;
 const counter=$('bulk-selected-count'),all=$('bulk-select-all'),apply=$('apply-bulk-question-settings');
 if(counter)counter.textContent=selected+' dari '+total+' soal dipilih';
 if(all){all.checked=total>0&&selected===total;all.indeterminate=selected>0&&selected<total}
 if(apply)apply.disabled=selected===0;
}
function applyBulkQuestionSettings(){
 draftQuestions=collectDraft();
 const indices=[...selectedQuestionIndices].filter(i=>i>=0&&i<draftQuestions.length);
 if(!indices.length)return toast('Centang satu atau beberapa soal terlebih dahulu.');
 const choice=$('bulk-choice-count').value;
 const setPoints=$('bulk-points-enabled').checked;
 const points=Number($('bulk-points').value);
 if(setPoints&&(!Number.isInteger(points)||points<1||points>100))return toast('Poin massal harus bilangan bulat 1 sampai 100.');
 let changedChoice=0,skippedText=0;
 indices.forEach(i=>{
  const q=draftQuestions[i];
  if(choice!=='keep'&&q.answer_type==='choice'){
   const count=Number(choice);
   q.answers=(Array.isArray(q.answers)?q.answers:[]).slice(0,count);
   while(q.answers.length<count)q.answers.push('');
   if(!Number.isInteger(Number(q.correct))||q.correct<0||q.correct>=count)q.correct=0;
   changedChoice++;
  }else if(choice!=='keep'&&q.answer_type==='text'){skippedText++}
  if(setPoints)q.points=points;
 });
 renderQuestionEditor();
 const messages=[];
 if(choice!=='keep')messages.push(changedChoice+' soal pilihan ganda diatur ke '+choice+' pilihan');
 if(setPoints)messages.push('poin '+points+' diterapkan ke '+indices.length+' soal');
 if(skippedText)messages.push(skippedText+' soal isian dilewati untuk jumlah pilihan');
 toast('Pengaturan massal selesai: '+(messages.join('; ')||'tidak ada perubahan yang dipilih')+'.');
}
function renderQuestionEditor(){
 const holder=$('question-editor');holder.innerHTML='';
 draftQuestions.forEach((q,i)=>{
  q.answer_type=q.answer_type==='text'?'text':'choice';
  if(!Array.isArray(q.answers))q.answers=['','','',''];
  q.answers=q.answers.slice(0,4);
  const count=q.answer_type==='text'?0:q.answers.length;
  if(q.answer_type==='choice'){while(q.answers.length<2)q.answers.push('');if(!Number.isInteger(Number(q.correct))||Number(q.correct)<0||Number(q.correct)>=q.answers.length)q.correct=0;}
  const card=document.createElement('div');card.className='qcard';card.dataset.qindex=i;
  let answerHtml='';
  if(q.answer_type==='text'){
   answerHtml='<div class="field"><label>Kunci jawaban isian (jawaban yang dianggap benar)</label><input class="input" data-correct-text maxlength="300" required value="'+esc(q.correct_text||'')+'" placeholder="Contoh: metamorfosis sempurna"></div><p class="helper">Pemeriksaan jawaban tidak membedakan huruf besar/kecil dan spasi berlebih.</p>';
  }else{
   answerHtml='<div class="field"><label>Pilihan jawaban · pilih kunci yang benar</label><div class="opts">'+q.answers.map((a,j)=>'<label class="opt-edit"><input type="radio" name="correct-'+i+'" value="'+j+'" '+(Number(q.correct)===j?'checked':'')+' aria-label="Jadikan opsi '+(j+1)+' sebagai jawaban benar"><input type="text" data-answer="'+j+'" value="'+esc(a)+'" maxlength="300" placeholder="Pilihan '+String.fromCharCode(65+j)+'" required></label>').join('')+'</div></div>';
  }
  const typeOptions='<option value="2" '+(q.answer_type==='choice'&&count===2?'selected':'')+'>Pilihan ganda A dan B</option><option value="3" '+(q.answer_type==='choice'&&count===3?'selected':'')+'>Pilihan ganda A, B, dan C</option><option value="4" '+(q.answer_type==='choice'&&count===4?'selected':'')+'>Pilihan ganda A, B, C, dan D</option><option value="text" '+(q.answer_type==='text'?'selected':'')+'>Isian / jawaban singkat</option>';
  card.innerHTML='<div class="qtop"><label style="display:flex;align-items:center;gap:8px"><input class="slide-toggle" type="checkbox" role="switch" data-select-question="'+i+'" '+(selectedQuestionIndices.has(i)?'checked':'')+'> <b>PERTANYAAN '+(i+1)+'</b></label>'+(draftQuestions.length>1?'<button type="button" class="mini" data-remove="'+i+'">Hapus</button>':'')+'</div><div class="field"><label>Teks pertanyaan</label><textarea class="input" data-qtext rows="2" required maxlength="1000" placeholder="Tulis pertanyaan di sini">'+esc(q.text)+'</textarea></div><div class="field"><label>Bentuk jawaban</label><select class="input" data-answer-type>'+typeOptions+'</select></div>'+answerHtml+'<div class="question-config"><div class="field"><label>Poin soal</label><input class="input" data-points type="number" min="1" max="100" step="1" value="'+(Number(q.points)||1)+'" required></div><div class="field"><label>Waktu per soal</label><select class="input" data-seconds><option value="15" '+(Number(q.seconds)===15?'selected':'')+'>15 detik</option><option value="20" '+(Number(q.seconds)===20?'selected':'')+'>20 detik</option><option value="30" '+(Number(q.seconds||30)===30?'selected':'')+'>30 detik</option><option value="45" '+(Number(q.seconds)===45?'selected':'')+'>45 detik</option><option value="60" '+(Number(q.seconds)===60?'selected':'')+'>60 detik</option><option value="90" '+(Number(q.seconds)===90?'selected':'')+'>90 detik</option><option value="120" '+(Number(q.seconds)===120?'selected':'')+'>120 detik</option></select></div></div><div class="field"><label>Tujuan Pembelajaran / indikator (opsional)</label><input class="input" data-learning-target maxlength="180" value="'+esc(q.learning_target||'')+'" placeholder="Contoh: Mengidentifikasi tahapan daur hidup kupu-kupu"></div><div class="field"><label>Pembahasan setelah menjawab (opsional)</label><textarea class="input" data-explanation rows="2" maxlength="1000" placeholder="Penjelasan singkat jawaban yang benar">'+esc(q.explanation||'')+'</textarea></div><p class="helper" style="margin:0">Kunci jawaban tidak dikirim ke perangkat siswa. Poin dihitung otomatis di database.</p>';
  holder.appendChild(card);
 });
 holder.querySelectorAll('[data-answer-type]').forEach(select=>select.addEventListener('change',()=>{
  draftQuestions=collectDraft();
  const card=select.closest('[data-qindex]'),q=draftQuestions[Number(card.dataset.qindex)],value=select.value;
  if(value==='text'){q.answer_type='text';q.answers=[];}
  else{const count=Number(value);q.answer_type='choice';if(!Array.isArray(q.answers)||q.answers.length<2)q.answers=['','','',''];q.answers=q.answers.slice(0,count);while(q.answers.length<count)q.answers.push('');if(q.correct>=count)q.correct=0;}
  renderQuestionEditor();
 }));
 holder.querySelectorAll('[data-remove]').forEach(b=>b.onclick=()=>{draftQuestions=collectDraft();draftQuestions.splice(Number(b.dataset.remove),1);selectedQuestionIndices.clear();renderQuestionEditor()});
 holder.querySelectorAll('[data-select-question]').forEach(box=>box.addEventListener('change',()=>{const i=Number(box.dataset.selectQuestion);if(box.checked)selectedQuestionIndices.add(i);else selectedQuestionIndices.delete(i);updateBulkSelectionUI()}));
 updateBulkSelectionUI();
}
async function resetQuizEditor(){
 editingQuizId=null;selectedQuestionIndices.clear();$('quiz-form').reset();$('quiz-title').value='';$('quiz-subject').value='';$('quiz-grade').value='';draftQuestions=[emptyQuestion()];renderQuestionEditor();$('quiz-form').querySelector('button[type=submit]').textContent='💾 Simpan kuis online';$('cancel-quiz-edit').classList.add('hidden');
}
async function editQuiz(id){
 const q=quizzes.find(x=>x.id===id);if(!q)return;
 editingQuizId=id;selectedQuestionIndices.clear();$('quiz-title').value=q.title||'';$('quiz-subject').value=q.subject||'';$('quiz-grade').value=q.grade||'';
 draftQuestions=(q.questions||[]).map(x=>({...x,answer_type:x.answer_type==='text'?'text':'choice',answers:Array.isArray(x.answers)?[...x.answers]:[],correct_text:x.correct_text||''}));
 if(!draftQuestions.length)draftQuestions=[emptyQuestion()];
 renderQuestionEditor();$('quiz-form').querySelector('button[type=submit]').textContent='💾 Simpan perubahan kuis';$('cancel-quiz-edit').classList.remove('hidden');
 setPage('quizzes');$('quiz-title').focus();toast('Mode edit kuis aktif. Perubahan menggantikan isi kuis ini.');
}
async function deleteQuiz(id){
 const q=quizzes.find(x=>x.id===id);if(!q)return;
 if(assignments.some(a=>a.quiz_id===id))return toast('Kuis ini masih dipakai Tugas/PR. Hapus atau ubah dulu tugas yang terkait.');
 if(!window.confirm('Hapus kuis "'+q.title+'"? Tindakan ini tidak dapat dibatalkan.'))return;
 try{const {error}=await db.from('quizzes').delete().eq('id',id).eq('owner_id',user.id);if(error)throw error;await loadAll();toast('Kuis berhasil dihapus.')}catch(e){toast('Gagal menghapus kuis: '+e.message)}
}
async function createQuiz(e){
 e.preventDefault();const title=$('quiz-title').value.trim(),qs=collectDraft();
 if(!title)return toast('Isi judul kuis.');
 if(!qs.length||qs.some(q=>!q.text))return toast('Isi teks setiap pertanyaan.');
 if(qs.some(q=>q.answer_type==='choice'&&(q.answers.length<2||q.answers.length>4||q.answers.some(a=>!a))))return toast('Lengkapi seluruh pilihan jawaban A–B, A–C, atau A–D.');
 if(qs.some(q=>q.answer_type==='text'&&!q.correct_text))return toast('Isi kunci jawaban untuk setiap soal isian.');
 if(qs.some(q=>q.answer_type==='choice'&&(!Number.isInteger(q.correct)||q.correct<0||q.correct>=q.answers.length)))return toast('Pilih kunci jawaban yang tersedia pada setiap soal pilihan ganda.');
 if(qs.some(q=>!Number.isInteger(q.points)||q.points<1||q.points>100))return toast('Poin setiap soal harus bilangan bulat 1 sampai 100.');
 const wasEditing=Boolean(editingQuizId);
 if(wasEditing){const linked=assignments.filter(a=>a.quiz_id===editingQuizId&&a.is_active);if(linked.length&&!window.confirm('Kuis ini sedang dipakai '+linked.length+' tugas aktif. Perubahan soal akan berlaku pada tautan tugas tersebut juga. Lanjutkan menyimpan perubahan?'))return;}
 try{
  const payload={title,subject:$('quiz-subject').value.trim(),grade:$('quiz-grade').value.trim(),questions:qs};
  const result=wasEditing
   ? await db.from('quizzes').update(payload).eq('id',editingQuizId).eq('owner_id',user.id)
   : await db.from('quizzes').insert({owner_id:user.id,...payload});
  if(result.error)throw result.error;
  await resetQuizEditor();await loadAll();toast(wasEditing?'Kuis diperbarui.':'Kuis disimpan.');
 }catch(e){toast('Gagal menyimpan kuis: '+e.message)}
}
function toLocalDateTimeValue(value){
 const date=value instanceof Date?value:new Date(value);
 if(Number.isNaN(date.getTime()))return '';
 return new Date(date.getTime()-date.getTimezoneOffset()*60000).toISOString().slice(0,16);
}
function localDateTimeToIso(value){
 const match=String(value||'').match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/);
 if(!match)throw new Error('Isi tenggat dengan tanggal dan jam yang valid.');
 const y=Number(match[1]),mo=Number(match[2]),day=Number(match[3]),hour=Number(match[4]),minute=Number(match[5]);
 const local=new Date(y,mo-1,day,hour,minute,0,0);
 if(local.getFullYear()!==y||local.getMonth()!==mo-1||local.getDate()!==day||local.getHours()!==hour||local.getMinutes()!==minute)throw new Error('Tanggal atau jam tenggat tidak valid.');
 return local.toISOString();
}
function syncAssignmentDeadline(){
 const enabled=$('assignment-deadline-enabled').checked;
 $('assignment-due').disabled=!enabled;
 $('assignment-due').required=enabled;
 $('assignment-due').min=toLocalDateTimeValue(new Date(Date.now()+60000));
}
function resetAssignmentForm(){
 editingAssignmentId=null;
 $('assignment-form').reset();
 $('assignment-deadline-enabled').checked=false;
 $('assignment-show-results').checked=true;
 $('assignment-show-correct').checked=true;
 $('assignment-show-explanations').checked=true;
 $('assignment-allow-retry').checked=false;
 $('assignment-due').value='';
 syncAssignmentDeadline();
 $('cancel-assignment-edit').classList.add('hidden');
 $('save-assignment-btn').textContent='🚀 Buat tugas & kode siswa';
}
function editAssignment(id){
 const a=assignments.find(x=>x.id===id);if(!a)return;
 editingAssignmentId=id;
 $('assignment-title').value=a.title;
 $('assignment-class').value=a.class_id;
 $('assignment-quiz').value=a.quiz_id;
 $('assignment-type').value=a.activity_type||'homework';
 $('assignment-mode').value=a.display_mode||'standard';
 $('assignment-instructions').value=a.instructions||'';
 $('assignment-show-results').checked=a.show_results!==false;
 $('assignment-show-correct').checked=a.show_correct_answers!==false;
 $('assignment-show-explanations').checked=a.show_explanations!==false;
 $('assignment-allow-retry').checked=a.allow_retry===true;
 $('assignment-deadline-enabled').checked=Boolean(a.due_at);
 $('assignment-due').value=a.due_at?toLocalDateTimeValue(a.due_at):'';
 syncAssignmentDeadline();
 $('cancel-assignment-edit').classList.remove('hidden');
 $('save-assignment-btn').textContent='💾 Simpan perubahan tugas';
 setPage('assignments');
 $('assignment-title').focus();
 toast('Mode edit tugas aktif. Kode tautan tetap sama.');
}
async function toggleAssignment(id){
 const a=assignments.find(x=>x.id===id);if(!a)return;
 const active=!a.is_active;
 if(!window.confirm(active?'Aktifkan kembali tugas ini?':'Arsipkan tugas ini? Siswa tidak bisa mengerjakan tugas yang diarsipkan.'))return;
 try{
  const {error}=await db.from('assignments').update({is_active:active}).eq('id',id).eq('owner_id',user.id);
  if(error)throw error;
  await loadAll();toast(active?'Tugas diaktifkan.':'Tugas diarsipkan.');
 }catch(e){toast('Gagal mengubah status tugas: '+e.message)}
}
async function deleteAssignment(id){
 const a=assignments.find(x=>x.id===id);if(!a)return;
 const {count,error:countError}=await db.from('submissions').select('id',{count:'exact',head:true}).eq('assignment_id',id);
 if(countError)return toast('Tidak dapat memeriksa hasil tugas: '+countError.message);
 const resultCount=Number(count)||0;
 const warning=resultCount
  ? `\n\nPerhatian: ${resultCount} hasil siswa dan seluruh nilainya juga akan dihapus permanen. Data yang terhapus tidak dapat dipulihkan.`
  : '';
 const promptText=`Hapus tugas "${a.title}" dengan kode ${a.code}?\n\nTautan siswa tidak akan berlaku lagi.${warning}\n\nLanjutkan menghapus?`;
 if(!window.confirm(promptText))return;
 try{
  const {error}=await db.from('assignments').delete().eq('id',id).eq('owner_id',user.id);
  if(error)throw error;
  await loadAll();
  if(assignments.some(x=>x.id===id))throw new Error('Tugas masih tercatat. Segarkan halaman lalu periksa kembali.');
  toast(resultCount
   ? `Tugas dihapus bersama ${resultCount} hasil siswa.`
   : 'Tugas berhasil dihapus.');
 }catch(e){toast('Gagal menghapus tugas: '+e.message)}
}
async function createAssignment(e){
 e.preventDefault();
 const title=$('assignment-title').value.trim(),class_id=$('assignment-class').value,quiz_id=$('assignment-quiz').value;
 if(!title||!class_id||!quiz_id)return toast('Isi nama tugas, pilih kelas dan kuis.');
 let due_at=null;
 try{
  if($('assignment-deadline-enabled').checked){
   const value=$('assignment-due').value;
   if(!value)return toast('Pilih tanggal dan jam tenggat.');
   due_at=localDateTimeToIso(value);
   if(new Date(due_at).getTime()<=Date.now())return toast('Tenggat harus berada di masa mendatang. Pilih waktu yang masih akan datang.');
  }
  const payload={title,class_id,quiz_id,activity_type:$('assignment-type').value,display_mode:$('assignment-mode').value,instructions:$('assignment-instructions').value.trim(),due_at,show_results:$('assignment-show-results').checked,show_correct_answers:$('assignment-show-correct').checked,show_explanations:$('assignment-show-explanations').checked,allow_retry:$('assignment-allow-retry').checked};
  const wasEditing=Boolean(editingAssignmentId);
  let saved=null;
  if(wasEditing){
   const result=await db.from('assignments').update(payload).eq('id',editingAssignmentId).eq('owner_id',user.id).select().single();
   if(result.error)throw result.error;
   saved=result.data;
  }else{
   for(let attempt=0;attempt<4&&!saved;attempt++){
    const result=await db.from('assignments').insert({owner_id:user.id,...payload,code:randomCode(),is_active:true}).select().single();
    if(!result.error)saved=result.data;
    else if(!String(result.error.message).toLowerCase().includes('duplicate'))throw result.error;
   }
   if(!saved)throw new Error('Belum berhasil membuat kode unik. Coba lagi.');
  }
  resetAssignmentForm();
  await loadAll();
  const link=shareUrl(saved);
  const notice=$('share-notice');
  notice.classList.remove('hidden');
  notice.textContent=(wasEditing?'Perubahan tugas tersimpan. ':'Tugas berhasil dibuat. ')+'Kode: '+saved.code+' · Tenggat: '+(saved.due_at?dateText(saved.due_at):'Tanpa batas waktu')+' · Tautan: '+link;
  const linkButton=document.createElement('button');linkButton.type='button';linkButton.className='btn blue';linkButton.textContent='Salin tautan';linkButton.onclick=async()=>{await copyText(link);toast('Tautan tugas disalin.')};
  const codeButton=document.createElement('button');codeButton.type='button';codeButton.className='btn secondary';codeButton.textContent='Salin kode';codeButton.onclick=async()=>{await copyText(saved.code);toast('Kode tugas disalin.')};
  notice.appendChild(document.createElement('br'));notice.append(linkButton,codeButton);
  toast(wasEditing?'Tugas diperbarui.':'Tugas tersedia untuk siswa dari HP.');
 }catch(e){toast('Gagal menyimpan tugas: '+e.message)}
}

function getResultsExportRows(){
 return submissions.map((s,index)=>{
  const assignment=assignments.find(x=>x.id===s.assignment_id);
  const classInfo=classes.find(x=>x.id===assignment?.class_id);
  const quiz=quizzes.find(x=>x.id===assignment?.quiz_id);
  return {
   "No.":index+1,
   "Nama Siswa":s.student_name||"",
   "Nama Tugas":assignment?.title||"Tugas dihapus",
   "Mata Pelajaran":quiz?.subject||"",
   "Kelas":classInfo?.name||"",
   "Skor":Number(s.score)||0,
   "Skor Maksimal":Number(s.total)||0,
   "Nilai":Number(s.percent)||0,
   "Waktu Selesai":s.finished_at?new Date(s.finished_at).toLocaleString("id-ID"):""
  };
 });
}
function createResultsWorkbook(){
 if(!window.XLSX)throw new Error("Fitur Excel belum siap. Muat ulang halaman lalu coba lagi.");
 const rows=getResultsExportRows();
 if(!rows.length)throw new Error("Belum ada hasil siswa untuk disimpan.");
 const sheet=XLSX.utils.json_to_sheet(rows);
 sheet["!cols"]=[{wch:7},{wch:30},{wch:30},{wch:22},{wch:18},{wch:12},{wch:16},{wch:12},{wch:24}];
 const workbook=XLSX.utils.book_new();
 XLSX.utils.book_append_sheet(workbook,sheet,"Rekap Nilai");
 return workbook;
}
function resultFileName(){
 const now=new Date();
 const pad=n=>String(n).padStart(2,"0");
 return "KelasCerdas_Rekap_Nilai_"+now.getFullYear()+"-"+pad(now.getMonth()+1)+"-"+pad(now.getDate())+"_"+pad(now.getHours())+pad(now.getMinutes())+".xlsx";
}
function downloadResultsExcel(){
 try{
  const workbook=createResultsWorkbook();
  XLSX.writeFile(workbook,resultFileName());
  toast("Rekap nilai berhasil diunduh.");
 }catch(error){toast(error.message||"Rekap nilai belum dapat diunduh.");}
}
async function saveResultsToDrive(){
 const button=$("save-results-drive"),status=$("results-drive-status");
 if(!button||!status)return;
 const oldText=button.textContent;
 button.disabled=true;button.textContent="Menyimpan ke Drive…";
 status.className="notice";status.textContent="Memeriksa koneksi Google Drive…";status.classList.remove("hidden");
 try{
  if(!db||!user)throw new Error("Silakan masuk ke Panel Guru terlebih dahulu.");
  if(!window.XLSX)throw new Error("Fitur Excel belum siap. Muat ulang halaman lalu coba lagi.");
  const connection=await callDriveFunction("status");
  if(!connection.connected)throw new Error("Google Drive belum terhubung. Buka menu Google Drive dan hubungkan akun sekolah terlebih dahulu.");
  if(!submissions.length)await loadResults();
  const workbook=createResultsWorkbook();
  const base64=XLSX.write(workbook,{bookType:"xlsx",type:"base64"});
  const response=await callDriveFunction("upload_report",{
   file_name:resultFileName(),
   mime_type:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
   file_base64:base64
  });
  if(!response.saved)throw new Error("Google Drive belum mengonfirmasi penyimpanan berkas.");
  status.className="success";
  status.textContent="Berhasil disimpan di Google Drive: "+response.folder+"/"+response.file_name+". ";
  if(response.web_view_link){
   const link=document.createElement("a");
   link.href=response.web_view_link;
   link.target="_blank";link.rel="noopener noreferrer";
   link.textContent="Buka berkas di Google Drive";
   link.style.display="inline-block";link.style.marginLeft="8px";
   link.style.fontWeight="800";
   status.appendChild(link);
  }
  toast("Rekap nilai berhasil disimpan ke Google Drive.");
 }catch(error){
  status.className="error";
  status.textContent=error.message||"Rekap nilai gagal disimpan ke Google Drive.";
  toast(status.textContent);
 }finally{
  button.disabled=false;button.textContent=oldText;
 }
}

async function loadResults(){if(!db||!user)return;const body=$('results-body');body.innerHTML='<tr><td colspan="6" class="subtle">Memuat hasil…</td></tr>';try{const {data,error}=await db.from('submissions').select('id,assignment_id,student_name,score,total,percent,finished_at').order('finished_at',{ascending:false}).limit(500);if(error)throw error;submissions=data||[];$('stat-submissions').textContent=submissions.length;if(!submissions.length){body.innerHTML='<tr><td colspan="6" class="subtle">Belum ada siswa mengumpulkan jawaban.</td></tr>';return}body.innerHTML=submissions.map(s=>{const a=assignments.find(x=>x.id===s.assignment_id);const cl=classes.find(c=>c.id===a?.class_id);return `<tr><td><strong>${esc(s.student_name)}</strong></td><td>${esc(a?.title||'Tugas dihapus')}</td><td>${esc(cl?.name||'—')}</td><td>${s.score}/${s.total}</td><td><span class="badge ${s.percent>=75?'b-green':s.percent>=50?'b-yellow':'b-pink'}">${s.percent}</span></td><td>${dateText(s.finished_at)}</td></tr>`}).join('')}catch(e){body.innerHTML=`<tr><td colspan="6" class="subtle">Gagal memuat hasil: ${esc(e.message)}</td></tr>`;toast('Gagal memuat hasil siswa.')}}
let pendingImport=null,pendingImportTitle='',pendingImportSubject='',pendingImportGrade='';
function normHead(v){return String(v??'').trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[_-]+/g,' ').replace(/\s+/g,' ')}
function parseCsvText(text){const rows=[];let row=[],cell='',quoted=false;for(let i=0;i<text.length;i++){const c=text[i];if(c==='"'){if(quoted&&text[i+1]==='"'){cell+='"';i++}else quoted=!quoted}else if(c===','&&!quoted){row.push(cell);cell=''}else if((c==='\n'||c==='\r')&&!quoted){if(c==='\r'&&text[i+1]==='\n')i++;row.push(cell);if(row.some(v=>String(v).trim()!==''))rows.push(row);row=[];cell=''}else cell+=c}row.push(cell);if(row.some(v=>String(v).trim()!==''))rows.push(row);if(!rows.length)return [];const headers=rows.shift().map(h=>String(h).replace(/^\uFEFF/,'').trim());return rows.map(r=>Object.fromEntries(headers.map((h,i)=>[h,r[i]??''])))}
function valByAlias(row,aliases){const entries=Object.entries(row||{});for(const alias of aliases){const n=normHead(alias);const f=entries.find(([k])=>normHead(k)===n);if(f)return f[1]}return ''}
function validateImportedRows(rows){
 const qs=[],errors=[],subjects=new Map(),grades=new Map();
 rows.forEach((r,i)=>{
  const rowNo=i+2;
  const text=String(valByAlias(r,['Pertanyaan','Soal','Teks Pertanyaan'])).trim();
  const typeRaw=String(valByAlias(r,['Jenis Jawaban','Bentuk Jawaban','Tipe Jawaban'])).trim().toLowerCase();
  const answer_type=['isian','text','jawaban singkat','uraian singkat'].includes(typeRaw)?'text':'choice';
  const allAnswers=['A','B','C','D'].map(letter=>String(valByAlias(r,['Pilihan '+letter,'Opsi '+letter,'Jawaban '+letter,letter])).trim());
  let last=-1;allAnswers.forEach((a,j)=>{if(a)last=j});
  const answers=answer_type==='text'?[]:allAnswers.slice(0,last+1);
  const keyRaw=String(valByAlias(r,['Kunci Jawaban','Kunci','Jawaban Benar','Kunci Jawaban (A/B/C/D)'])).trim().toUpperCase();
  const correct_text=String(valByAlias(r,['Kunci Jawaban Isian','Kunci Isian','Jawaban Isian','Kunci Teks'])).trim()||(answer_type==='text'?String(valByAlias(r,['Kunci Jawaban','Kunci','Jawaban Benar'])).trim():'');
  const keyMap={'A':0,'B':1,'C':2,'D':3,'1':0,'2':1,'3':2,'4':3,'JAWABAN A':0,'JAWABAN B':1,'JAWABAN C':2,'JAWABAN D':3};
  const correct=keyMap[keyRaw];
  const secRaw=String(valByAlias(r,['Waktu (detik)','Waktu','Detik'])).trim();
  const seconds=secRaw?Number(secRaw):30;
  const pointsRaw=String(valByAlias(r,['Poin','Nilai Soal','Bobot'])).trim();
  const points=pointsRaw?Number(pointsRaw):1;
  const explanation=String(valByAlias(r,['Pembahasan','Penjelasan','Ulasan'])).trim();
  const learning_target=String(valByAlias(r,['Tujuan Pembelajaran','Indikator','TP'])).trim();
  const subject=String(valByAlias(r,['Mata Pelajaran','Mapel','Subjek'])).trim();
  const grade=String(valByAlias(r,['Kelas','Kelas Target','Tingkat'])).trim();
  if(subject)subjects.set(normHead(subject),subject);
  if(grade)grades.set(normHead(grade),grade);
  const isBlank=!text&&allAnswers.every(a=>!a)&&!keyRaw&&!correct_text;
  if(isBlank)return;
  const problems=[];
  if(!text)problems.push('pertanyaan kosong');
  if(answer_type==='text'){
   if(!correct_text)problems.push('kunci jawaban isian wajib diisi');
  }else{
   if(answers.length<2||answers.length>4)problems.push('pilihan harus berjumlah 2, 3, atau 4');
   if(answers.some(a=>!a))problems.push('pilihan jawaban tidak boleh bolong');
   if(correct===undefined||correct<0||correct>=answers.length)problems.push('kunci harus sesuai pilihan A sampai D yang tersedia');
  }
  if(!Number.isFinite(seconds)||seconds<5||seconds>600)problems.push('waktu harus 5–600 detik');
  if(!Number.isInteger(points)||points<1||points>100)problems.push('poin harus bilangan bulat 1–100');
  if(problems.length){errors.push({row:rowNo,text:text||'(tanpa teks)',message:problems.join('; ')});return}
  qs.push({text,answer_type,answers,correct,correct_text,seconds,points,learning_target,explanation,subject,grade});
 });
 if(subjects.size>1)errors.push({row:'—',text:'Mata pelajaran',message:'Satu file template hanya boleh berisi satu mata pelajaran.'});
 if(grades.size>1)errors.push({row:'—',text:'Kelas target',message:'Satu file template hanya boleh berisi satu kelas target.'});
 if(qs.length>100)errors.push({row:'—',text:'Jumlah soal',message:'Maksimal 100 soal dalam satu kuis.'});
 if(!qs.length&&!errors.length)errors.push({row:'—',text:'Tidak ada soal',message:'Tambahkan minimal satu soal yang terisi.'});
 return {questions:qs,errors,subject:[...subjects.values()][0]||'',grade:[...grades.values()][0]||''};
}
function setImportStatus(text,type='notice'){const el=$('import-status');el.className=type;el.textContent=text;el.classList.remove('hidden')}
function renderImportPreview(result,fileName){pendingImport=result.questions;pendingImportTitle=String(fileName||'').replace(/\.[^.]+$/,'').replace(/[_-]+/g,' ').trim();pendingImportSubject=result.subject||'';pendingImportGrade=result.grade||'';const body=$('import-preview-body');const valid=result.questions;const errors=result.errors;const rows=[];valid.slice(0,8).forEach((q,i)=>rows.push(`<tr><td>${i+1}</td><td>${esc(q.text)}</td><td>${q.answer_type==='text'?'ISIAN':('ABCD'[q.correct]||'—')}</td><td><span class="badge b-green">Valid</span></td></tr>`));errors.slice(0,8).forEach(e=>rows.push(`<tr><td>${esc(e.row)}</td><td>${esc(e.text)}</td><td>—</td><td><span class="badge b-yellow">${esc(e.message)}</span></td></tr>`));body.innerHTML=rows.join('')||'<tr><td colspan="4">Tidak ada baris soal yang terbaca.</td></tr>';$('import-summary').textContent=`Berkas: ${fileName}. ${valid.length} soal valid${errors.length?`, ${errors.length} baris perlu diperbaiki`:''}. Periksa pratinjau sebelum menggunakan soal.`;$('apply-import').disabled=!valid.length||errors.length>0;$('import-preview').classList.remove('hidden');if(errors.length)setImportStatus(`Ada ${errors.length} baris yang perlu diperbaiki. Perbaiki file Excel/CSV lalu unggah kembali; soal belum dimasukkan ke editor.`, 'error');else setImportStatus(`${valid.length} soal valid. File valid dan dapat dimuat langsung ke editor; belum tersimpan sampai tombol Simpan Kuis ditekan.`, 'success')}
async function handleQuestionFile(e){const file=e.target.files?.[0];if(!file)return;$('import-preview').classList.add('hidden');pendingImport=null;setImportStatus('Membaca file…');try{let rows=[];if(/\.csv$/i.test(file.name)){rows=parseCsvText(await file.text())}else{if(!window.XLSX)throw new Error('Pembaca Excel belum tersedia. Coba unggah ulang setelah halaman dimuat, atau gunakan Template CSV.');const buf=await file.arrayBuffer();const book=XLSX.read(buf,{type:'array'});const sheet=book.Sheets[book.SheetNames[0]];if(!sheet)throw new Error('Sheet soal tidak ditemukan.');rows=XLSX.utils.sheet_to_json(sheet,{defval:'',raw:false})}if(!rows.length)throw new Error('File kosong atau baris judul tidak ditemukan. Gunakan template KelasCerdas.');const first=Object.keys(rows[0]||{}).map(normHead);if(!first.some(k=>['pertanyaan','soal','teks pertanyaan'].includes(k)))throw new Error('Kolom “Pertanyaan” tidak ditemukan. Gunakan judul kolom pada template KelasCerdas.');if(rows.length>101)throw new Error('File memuat lebih dari 100 baris data. Bagi menjadi beberapa kuis.');const result=validateImportedRows(rows);renderImportPreview(result,file.name);if(result.errors.length===0&&result.questions.length>0){const total=result.questions.length;applyImportedQuestions();setImportStatus('✅ '+total+' soal berhasil dimuat ke editor. Sekarang centang soal yang ingin diatur massal, lalu tekan Simpan kuis online.','success');$('bulk-question-panel').scrollIntoView({behavior:'smooth',block:'start'});toast(total+' soal berhasil dimuat otomatis.');}else{$('import-preview').scrollIntoView({behavior:'smooth',block:'center'});}}catch(err){setImportStatus(err.message||'File gagal dibaca. Periksa formatnya.','error');$('import-preview').classList.add('hidden')}finally{e.target.value=''}}
function applyImportedQuestions(){if(!pendingImport?.length)return;editingQuizId=null;selectedQuestionIndices.clear();$('quiz-form').querySelector('button[type=submit]').textContent='💾 Simpan kuis online';$('cancel-quiz-edit').classList.add('hidden');draftQuestions=pendingImport.map(q=>({...q,answers:[...q.answers]}));if(!$('quiz-title').value.trim())$('quiz-title').value=pendingImportTitle||'Kuis hasil impor';if(pendingImportSubject&&!$('quiz-subject').value.trim())$('quiz-subject').value=pendingImportSubject;if(pendingImportGrade&&!$('quiz-grade').value.trim())$('quiz-grade').value=pendingImportGrade;renderQuestionEditor();$('import-preview').classList.add('hidden');setImportStatus(`${draftQuestions.length} soal masuk ke editor dan masih bisa diubah satu per satu. Setelah selesai, klik “Simpan kuis online”.`,'success');$('quiz-title').focus();pendingImport=null}
$('question-file').addEventListener('change',handleQuestionFile);$('apply-import').addEventListener('click',applyImportedQuestions);$('cancel-import').addEventListener('click',()=>{$('import-preview').classList.add('hidden');pendingImport=null;setImportStatus('Impor dibatalkan. Tidak ada soal yang diubah.','notice')});
$('school-profile-form').addEventListener('submit',saveSchoolProfile);
$('activity-type-form').addEventListener('submit',saveLoginActivityType);
$('activity-type-edit').addEventListener('change',loadActivityTypeForm);
$('delete-activity-type').addEventListener('click',deleteLoginActivityType);
$('login-card-class').addEventListener('change',()=>{selectedLoginStudentIds.clear();loginCards=[];renderLoginStudentPicker();renderLoginCards()});
$('login-card-select-all').addEventListener('change',e=>selectAllLoginStudents(e.target.checked));
$('login-card-activity-type').addEventListener('change',()=>{loginCards=[];renderLoginCards()});
$('generate-login-cards').addEventListener('click',generateLoginCards);
$('print-login-cards').addEventListener('click',()=>{if(loginCards.length)window.print()});
$('clear-login-cards').addEventListener('click',clearLoginCards);
$('login-form').addEventListener('submit',login);$('logout-btn').addEventListener('click',logout);document.querySelectorAll('[data-tab]').forEach(b=>b.addEventListener('click',()=>setPage(b.dataset.tab)));document.querySelectorAll('[data-goto]').forEach(b=>b.addEventListener('click',()=>setPage(b.dataset.goto)));$('class-form').addEventListener('submit',createClass);$('student-form').addEventListener('submit',createStudent);$('student-bulk-names').addEventListener('input',()=>{const count=$('student-bulk-names').value.split(/\\r?\\n/).filter(x=>x.trim()).length;$('student-bulk-count').textContent=count+' nama';});$('reload-classes').addEventListener('click',loadAll);$('reload-quizzes').addEventListener('click',loadAll);$('reload-assignments').addEventListener('click',loadAll);$('reload-results').addEventListener('click',loadResults);$('download-results').addEventListener('click',downloadResultsExcel);$('save-results-drive').addEventListener('click',saveResultsToDrive);$('quiz-form').addEventListener('submit',createQuiz);$('bulk-select-all').addEventListener('change',()=>{if($('bulk-select-all').checked)selectedQuestionIndices=new Set(draftQuestions.map((q,i)=>i));else selectedQuestionIndices.clear();renderQuestionEditor()});$('bulk-points-enabled').addEventListener('change',()=>$('bulk-points').disabled=!$('bulk-points-enabled').checked);$('apply-bulk-question-settings').addEventListener('click',applyBulkQuestionSettings);$('cancel-quiz-edit').addEventListener('click',resetQuizEditor);$('assignment-form').addEventListener('submit',createAssignment);$('assignment-deadline-enabled').addEventListener('change',syncAssignmentDeadline);$('cancel-assignment-edit').addEventListener('click',resetAssignmentForm);syncAssignmentDeadline();$('add-question').addEventListener('click',()=>{draftQuestions=collectDraft();if(draftQuestions.length>=100)return toast('Maksimal 100 soal per kuis.');draftQuestions.push(emptyQuestion());renderQuestionEditor()});$('student-class').addEventListener('change',()=>{renderStudents();$('student-bulk-status').textContent='Kelas tujuan berubah. Tempel daftar nama siswa untuk kelas ini.'});$('drive-connect-btn').addEventListener('click',connectGoogleDrive);$('drive-refresh-btn').addEventListener('click',()=>refreshDriveStatus());renderQuestionEditor();init();
})();
