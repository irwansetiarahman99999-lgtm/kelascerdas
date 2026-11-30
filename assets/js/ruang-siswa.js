/* KelasCerdas — Ruang Siswa. Student workflow and activity runtime. */

(()=>{'use strict';const $=id=>document.getElementById(id);const cfg=window.KELASCERDAS_CONFIG||{};let db=null,activity=null,pendingActivity=null,idx=0,answers=[],attemptToken='',timerHandle=null,timerIndex=-1,remainingSeconds=0;const timedOutQuestions=new Set();const letters=['A','B','C','D'];
function configured(){return cfg.supabaseUrl&&cfg.supabaseAnonKey&&!cfg.supabaseUrl.includes('PROJECT-ANDA')&&!cfg.supabaseAnonKey.includes('TEMPEL_')&&window.supabase}
function showOnly(id){['join-card','intro-card','quiz-card','result-card'].forEach(x=>$(x).classList.toggle('hidden',x!==id))}
function setMessage(text,type='msg'){const el=$('join-message');el.className=type;el.textContent=text;el.classList.remove('hidden')}
function errorBox(text){$('quiz-error').textContent=text;$('quiz-error').classList.remove('hidden')}
function freshToken(){return crypto.randomUUID?crypto.randomUUID():Date.now().toString(36)+'-'+Math.random().toString(36).slice(2)+Math.random().toString(36).slice(2)}
function modeTka(){return activity?.display_mode==='tka'}
function isAnswered(i){
 if(timedOutQuestions.has(i))return true;
 const q=activity?.questions?.[i],answer=answers[i];
 if(q?.answer_type==='text')return typeof answer==='string'&&answer.trim().length>0;
 return answer!==null&&answer!==undefined;
}
function allAnswered(){return Boolean(activity?.questions?.length)&&activity.questions.every((q,i)=>isAnswered(i))}
async function lookup(e){
  e.preventDefault();
  if(!configured()){setMessage('Aplikasi belum dikonfigurasi oleh pengelola. Beri tahu guru.');return}
  if(!db)db=window.supabase.createClient(cfg.supabaseUrl,cfg.supabaseAnonKey,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}});
  const code=$('code').value.trim().toUpperCase();
  if(!/^[A-HJ-NP-Z2-9]{6}$/.test(code)){setMessage('Kode harus terdiri dari 6 karakter. Periksa kembali kode dari guru.');return}
  const button=$('join-form').querySelector('button');
  button.disabled=true;
  $('join-message').classList.add('hidden');
  try{
    if(pendingActivity&&pendingActivity.code===code){
      const name=$('student-name').value;
      if(!name){setMessage('Silakan pilih nama lengkapmu dari daftar.');return}
      if(!Array.isArray(pendingActivity.student_names)||!pendingActivity.student_names.includes(name)){
        setMessage('Nama tidak sesuai daftar kelas. Silakan pilih nama yang tersedia.');return
      }
      const {data:canAttempt,error:attemptError}=await db.rpc('can_student_attempt',{p_code:code,p_student_name:name});
      if(attemptError)throw attemptError;
      if(canAttempt!==true){
        setMessage('Kamu sudah mengerjakan tugas ini. Guru belum mengizinkan pengerjaan ulang. Hubungi guru jika perlu mengulang.');
        return
      }
      activity=pendingActivity;
      activity.studentName=name;
      answers=Array(activity.questions.length).fill(null);
      attemptToken=freshToken();
      document.body.classList.toggle('tka-body',modeTka());
      $('activity-mode').textContent=modeTka()?'SIMULASI TKA':'MODE STANDAR';
      $('activity-mode').classList.toggle('tka',modeTka());
      $('activity-title').textContent=activity.title||activity.quiz_title||'Kuis';
      $('activity-subtitle').textContent=`${activity.class_name||'Kelas'} · ${activity.questions.length} soal · Kode ${activity.code} · Pengulangan: ${activity.allow_retry?'Diizinkan':'Tidak diizinkan'}`;
      $('activity-instructions').textContent=activity.instructions||'Baca setiap pertanyaan dengan teliti. Nilai ditampilkan setelah jawaban dikirim.';
      $('begin-btn').textContent=modeTka()?'Mulai simulasi TKA →':'Mulai kuis →';
      showOnly('intro-card');
      return;
    }

    button.textContent='Memeriksa kode tugas…';
    const {data,error}=await db.rpc('get_public_activity',{p_code:code});
    if(error)throw error;
    if(!data||!Array.isArray(data.questions)||!data.questions.length)throw new Error('Tugas tidak memiliki soal yang bisa dikerjakan.');
    const names=Array.isArray(data.student_names)
      ? [...new Set(data.student_names.map(n=>String(n||'').trim()).filter(Boolean))]
      : [];
    if(!names.length)throw new Error('Belum ada siswa terdaftar pada kelas ini. Minta guru mendaftarkan nama siswa terlebih dahulu.');

    pendingActivity=data;
    const select=$('student-name');
    select.innerHTML='';
    const placeholder=document.createElement('option');
    placeholder.value='';
    placeholder.textContent='— Pilih nama lengkapmu —';
    select.appendChild(placeholder);
    names.forEach(name=>{
      const option=document.createElement('option');
      option.value=name;
      option.textContent=name;
      select.appendChild(option);
    });
    select.disabled=false;
    select.value='';
    $('student-name-field').classList.remove('hidden');
    setMessage(`Tugas ditemukan: ${data.title||data.quiz_title||'Kuis'} · ${names.length} nama terdaftar. Silakan pilih namamu, lalu tekan tombol mulai.`,'notice');
  }catch(err){
    pendingActivity=null;
    $('student-name-field').classList.add('hidden');
    $('student-name').disabled=true;
    $('student-name').innerHTML='<option value="">Cari kode tugas terlebih dahulu</option>';
    const rawMessage=String(err?.message||'');
    const technicalError=/record\s+["'].*?["']\s+has no field|column .* does not exist|schema cache|function .* does not exist|permission denied for function/i.test(rawMessage);
    setMessage(technicalError
      ? 'Layanan data tugas sedang mengalami gangguan. Coba lagi sebentar atau hubungi guru dengan menyebutkan kode tugas.'
      : (rawMessage||'Tugas belum dapat dimuat. Periksa kode dan koneksi internet.'));
  }finally{
    button.disabled=false;
    button.textContent=pendingActivity?'▶ Mulai tugas':'🔎 Cari tugas dan pilih nama';
  }
}
function clearQuestionTimer(){if(timerHandle){clearInterval(timerHandle);timerHandle=null}timerIndex=-1;remainingSeconds=0}
function showTimer(){const row=document.querySelector('.timer-row');$('timer-value').textContent=`${Math.max(0,remainingSeconds)} detik`;row?.classList.toggle('urgent',remainingSeconds<=5)}
function ensureQuestionTimer(){if(timerIndex===idx&&timerHandle){showTimer();return}if(timedOutQuestions.has(idx)){remainingSeconds=0;timerIndex=idx;showTimer();return}clearQuestionTimer();timerIndex=idx;remainingSeconds=Math.max(5,Math.min(600,Number(activity.questions[idx]?.seconds)||30));showTimer();timerHandle=setInterval(()=>{remainingSeconds=Math.max(0,remainingSeconds-1);showTimer();if(remainingSeconds<=0){clearInterval(timerHandle);timerHandle=null;timedOutQuestions.add(idx);if(answers[idx]===null)answers[idx]=activity.questions[idx]?.answer_type==='text'?'':-1;if(idx<activity.questions.length-1){idx++;renderQuestion()}else{renderQuestion();errorBox('Waktu soal terakhir habis. Jawaban kosong akan dinilai salah; tekan “Kirim jawaban”.')}}},1000)}
function start(){clearQuestionTimer();timedOutQuestions.clear();idx=0;answers=Array(activity.questions.length).fill(null);attemptToken=freshToken();document.body.classList.toggle('tka-body',modeTka());showOnly('quiz-card');renderQuestion()}
function renderQuestion(){
 const q=activity.questions[idx];
 $('quiz-title').textContent=activity.title||activity.quiz_title||'Kuis';
 $('q-count').textContent=`Soal ${idx+1} dari ${activity.questions.length}`;
 $('progress-fill').style.width=((idx+1)/activity.questions.length*100)+'%';
 $('quiz-mode').textContent=modeTka()?'SIMULASI TKA':'MODE STANDAR';
 $('quiz-mode').classList.toggle('tka',modeTka());
 $('question-points').textContent=`Nilai soal ini: ${Number(q.points)||1} poin`;
 $('question-text').textContent=q.text||`Pertanyaan ${idx+1}`;
 const box=$('answers');box.innerHTML='';
 const questionExpired=timedOutQuestions.has(idx);
 if(q.answer_type==='text'){
  const input=document.createElement('input');
  input.type='text';input.className='input';input.maxLength=600;
  input.autocomplete='off';input.spellcheck=true;
  input.placeholder='Ketik jawaban singkat di sini…';
  input.value=typeof answers[idx]==='string'?answers[idx]:'';
  input.disabled=questionExpired;input.style.gridColumn='1 / -1';input.style.width='100%';input.style.padding='16px';
  input.addEventListener('input',()=>{answers[idx]=input.value;$('submit-btn').disabled=!allAnswered()});
  box.appendChild(input);
 }else{
  (q.answers||[]).forEach((label,i)=>{
   if(!String(label??'').trim())return;
   const b=document.createElement('button');b.type='button';b.disabled=questionExpired;
   b.className='answer'+(answers[idx]===i?' selected':'');b.dataset.i=String(i);
   const letter=document.createElement('span');letter.className='letter';letter.textContent=letters[i];
   const text=document.createElement('span');text.textContent=label;
   b.append(letter,text);b.onclick=()=>{answers[idx]=i;renderQuestion()};box.appendChild(b);
  });
 }
 $('previous-btn').classList.toggle('hidden',idx===0);
 const last=idx===activity.questions.length-1;
 $('next-btn').classList.toggle('hidden',last);
 $('submit-btn').classList.toggle('hidden',!last);
 $('submit-btn').disabled=!allAnswered();
 $('answer-hint').textContent=questionExpired?'Waktu soal ini habis. Jawaban tidak bisa diubah lagi.':(q.answer_type==='text'?'Ketik jawaban singkat sesuai materi. Huruf besar/kecil dan spasi berlebih tidak memengaruhi pemeriksaan.':(modeTka()?'Simulasi ujian: jawaban dan nilai tidak ditampilkan sampai pengerjaan selesai.':'Pilih satu jawaban. Nilai ditampilkan setelah jawaban dikirim.'));
 $('quiz-error').classList.add('hidden');ensureQuestionTimer();
}
function next(){if(!isAnswered(idx)){errorBox(activity.questions[idx]?.answer_type==='text'?'Isi jawaban singkat sebelum melanjutkan.':'Pilih satu jawaban sebelum melanjutkan.');return}if(idx<activity.questions.length-1){clearQuestionTimer();idx++;renderQuestion()}}
async function submit(){clearQuestionTimer();if(!allAnswered()){errorBox('Masih ada pertanyaan yang belum dijawab.');return}const btn=$('submit-btn');btn.disabled=true;btn.textContent='Mengirim jawaban…';try{const {data,error}=await db.rpc('submit_public_activity',{p_code:activity.code,p_student_name:activity.studentName,p_answers:answers,p_attempt_token:attemptToken});if(error)throw error;if(!data?.saved)throw new Error('Database belum mengonfirmasi penyimpanan hasil.');showResult(data)}catch(e){errorBox('Jawaban belum terkirim: '+(e.message||'koneksi bermasalah')+'. Periksa koneksi lalu coba lagi.')}finally{btn.disabled=false;btn.textContent='Kirim jawaban ✓'}}
function showResult(res){
 showOnly('result-card');
 const hidden=res?.results_hidden===true;
 const score=Number(res.score)||0;
 const total=Number(res.total)||activity.questions.reduce((sum,q)=>sum+(Number(q.points)||1),0);
 const percent=Number(res.percent)||0;
 $('result-emoji').textContent=hidden?'✅':percent>=90?'🏆':percent>=70?'🎉':'💪';
 $('result-title').textContent=hidden?'Jawaban berhasil dikirim, '+activity.studentName+'!':'Selesai, '+activity.studentName+'!';
 $('result-score').classList.toggle('hidden',hidden);
 if(!hidden)$('result-score').textContent=`${score}/${total} poin`;
 $('result-text').textContent=hidden
  ?'Jawabanmu sudah tersimpan. Terima kasih telah mengerjakan '+(activity.title||activity.quiz_title||'tugas ini')+'.'
  :`Nilai kamu ${percent}/100. Terima kasih sudah mengerjakan ${activity.title||activity.quiz_title||'kuis'} dengan sungguh-sungguh.`;
 $('result-note').textContent=hidden
  ?'Guru mengatur agar nilai dan hasil telaah jawaban tidak ditampilkan kepada siswa. Hasil tetap tersimpan dan dapat dilihat guru.'
  :(res.duplicate?'Hasil percobaan ini sebelumnya sudah tersimpan.':'Jawaban berhasil tersimpan di database online dan dapat dilihat guru.');
 if(hidden){$('review-panel').classList.add('hidden');$('review-list').innerHTML=''}
 else{renderReview(res.review||[])}
 $('retry-btn').classList.toggle('hidden',activity.allow_retry!==true);
}
function renderReview(items){
 const panel=$('review-panel'),list=$('review-list');list.innerHTML='';
 if(!Array.isArray(items)||!items.length){panel.classList.add('hidden');return}
 items.forEach(item=>{
  const number=Number(item.number)||1,q=activity.questions[number-1]||{},options=Array.isArray(q.answers)?q.answers:[];
  const card=document.createElement('article');card.className='review-item '+(item.is_correct?'review-correct':'review-wrong');
  const header=document.createElement('div');header.className='review-head';
  const title=document.createElement('strong');title.textContent='Soal '+number;
  const status=document.createElement('span');status.className='review-status';status.textContent=item.is_correct?'✓ Benar':'✕ Perlu dipelajari';
  header.append(title,status);
  const question=document.createElement('p');question.className='review-question';question.textContent=item.text||q.text||'Pertanyaan';
  const selected=document.createElement('p');selected.className='review-answer';
  if(item.answer_type==='text'){
   selected.textContent='Jawabanmu: '+(item.selected_text||'Tidak dijawab');
  }else{
   selected.textContent='Jawabanmu: '+(Number(item.selected)>=0?(options[Number(item.selected)]||'Pilihan tidak ditemukan'):'Tidak dijawab');
  }
  const hasCorrect=item.answer_type==='text'
   ? typeof item.correct_text==='string'&&item.correct_text.length>0
   : item.correct!==null&&item.correct!==undefined;
  const correct=document.createElement('p');correct.className='review-answer';
  if(hasCorrect){
   correct.textContent=item.answer_type==='text'
    ? 'Jawaban yang diharapkan: '+item.correct_text
    : 'Jawaban benar: '+(options[Number(item.correct)]||'Tidak tersedia');
  }
  const points=document.createElement('p');points.className='review-points';points.textContent='Poin: '+(Number(item.earned)||0)+' / '+(Number(item.points)||1);
  card.append(header,question,selected);
  if(hasCorrect)card.appendChild(correct);
  card.appendChild(points);
  if(item.learning_target){const target=document.createElement('p');target.className='review-target';target.textContent='Tujuan Pembelajaran: '+item.learning_target;card.appendChild(target)}
  if(item.explanation){const explanation=document.createElement('p');explanation.className='review-explanation';explanation.textContent='Pembahasan: '+item.explanation;card.appendChild(explanation)}
  list.appendChild(card);
 });
 panel.classList.remove('hidden');
}
function retry(){answers=Array(activity.questions.length).fill(null);attemptToken=freshToken();start()}
function reset(){clearQuestionTimer();timedOutQuestions.clear();activity=null;pendingActivity=null;answers=[];attemptToken='';document.body.classList.remove('tka-body');showOnly('join-card');$('join-message').classList.add('hidden');$('student-name-field').classList.add('hidden');$('student-name').disabled=true;$('student-name').innerHTML='<option value="">Cari kode tugas terlebih dahulu</option>';const code=new URLSearchParams(location.search).get('code');$('code').value=code||''}
$('join-form').addEventListener('submit',lookup);$('begin-btn').addEventListener('click',start);$('back-join').addEventListener('click',()=>showOnly('join-card'));$('previous-btn').addEventListener('click',()=>{if(idx>0){clearQuestionTimer();idx--;renderQuestion()}});$('next-btn').addEventListener('click',next);$('submit-btn').addEventListener('click',submit);$('retry-btn').addEventListener('click',retry);$('new-activity-btn').addEventListener('click',reset);$('code').addEventListener('input',()=>{$('code').value=$('code').value.toUpperCase().replace(/[^A-Z0-9]/g,'').slice(0,6);if(pendingActivity&&pendingActivity.code!==$('code').value){pendingActivity=null;$('student-name-field').classList.add('hidden');$('student-name').disabled=true;$('student-name').innerHTML='<option value="">Cari kode tugas terlebih dahulu</option>';$('join-form').querySelector('button').textContent='🔎 Cari tugas dan pilih nama'}});const code=new URLSearchParams(location.search).get('code');if(code)$('code').value=code.toUpperCase();if(!configured())setMessage('Aplikasi belum dikonfigurasi oleh pengelola. Beri tahu guru.');
})();
