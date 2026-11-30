-- KelasCerdas Online — jalankan seluruh file ini sekali di Supabase > SQL Editor.
-- Skema awal untuk satu sekolah dan akun guru. Siswa tidak memerlukan akun.
create extension if not exists pgcrypto;

create table if not exists public.classes (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (length(trim(name)) between 1 and 100),
  grade text not null default '',
  teacher_name text not null default '',
  created_at timestamptz not null default now(),
  unique (owner_id, name)
);

create table if not exists public.students (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  class_id uuid not null references public.classes(id) on delete cascade,
  name text not null check (length(trim(name)) between 1 and 120),
  created_at timestamptz not null default now(),
  unique (class_id, name)
);

create table if not exists public.quizzes (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  title text not null check (length(trim(title)) between 1 and 150),
  subject text not null default '',
  grade text not null default '',
  questions jsonb not null check (jsonb_typeof(questions) = 'array' and jsonb_array_length(questions) between 1 and 100),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Migrasi aman jika tabel kuis sudah pernah dibuat dari versi sebelumnya.
alter table public.quizzes add column if not exists subject text not null default '';
alter table public.quizzes add column if not exists grade text not null default '';

create table if not exists public.assignments (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  class_id uuid not null references public.classes(id) on delete cascade,
  quiz_id uuid not null references public.quizzes(id) on delete cascade,
  title text not null check (length(trim(title)) between 1 and 150),
  code text not null unique check (code ~ '^[A-HJ-NP-Z2-9]{6}$'),
  activity_type text not null default 'homework' check (activity_type in ('homework','live')),
  display_mode text not null default 'standard' check (display_mode in ('standard','tka')),
  instructions text not null default '',
  due_at timestamptz,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.submissions (
  id uuid primary key default gen_random_uuid(),
  assignment_id uuid not null references public.assignments(id) on delete cascade,
  student_name text not null check (length(trim(student_name)) between 1 and 120),
  answers jsonb not null,
  score integer not null check (score >= 0),
  total integer not null check (total > 0),
  percent integer not null check (percent between 0 and 100),
  attempt_token text not null check (length(attempt_token) between 8 and 100),
  finished_at timestamptz not null default now(),
  unique (assignment_id, attempt_token)
);

create index if not exists students_class_id_idx on public.students(class_id);
create index if not exists assignments_owner_id_idx on public.assignments(owner_id);
create index if not exists assignments_code_idx on public.assignments(code);
create index if not exists submissions_assignment_id_idx on public.submissions(assignment_id);

-- Aktifkan RLS di semua tabel. Kunci jawaban hanya bisa dibaca pemilik kuis yang login.
alter table public.classes enable row level security;
alter table public.students enable row level security;
alter table public.quizzes enable row level security;
alter table public.assignments enable row level security;
alter table public.submissions enable row level security;

-- Bersihkan kebijakan apabila SQL ini dijalankan ulang.
drop policy if exists classes_owner_all on public.classes;
drop policy if exists students_owner_all on public.students;
drop policy if exists quizzes_owner_all on public.quizzes;
drop policy if exists assignments_owner_all on public.assignments;
drop policy if exists submissions_owner_read on public.submissions;

create policy classes_owner_all on public.classes for all to authenticated
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));

create policy students_owner_all on public.students for all to authenticated
  using (owner_id = (select auth.uid()) and exists (select 1 from public.classes c where c.id = class_id and c.owner_id = (select auth.uid())))
  with check (owner_id = (select auth.uid()) and exists (select 1 from public.classes c where c.id = class_id and c.owner_id = (select auth.uid())));

create policy quizzes_owner_all on public.quizzes for all to authenticated
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));

create policy assignments_owner_all on public.assignments for all to authenticated
  using (owner_id = (select auth.uid())
    and exists (select 1 from public.classes c where c.id = class_id and c.owner_id = (select auth.uid()))
    and exists (select 1 from public.quizzes q where q.id = quiz_id and q.owner_id = (select auth.uid())))
  with check (owner_id = (select auth.uid())
    and exists (select 1 from public.classes c where c.id = class_id and c.owner_id = (select auth.uid()))
    and exists (select 1 from public.quizzes q where q.id = quiz_id and q.owner_id = (select auth.uid())));

create policy submissions_owner_read on public.submissions for select to authenticated
  using (exists (select 1 from public.assignments a where a.id = assignment_id and a.owner_id = (select auth.uid())));

-- Beri akses tabel hanya kepada guru yang login. Peserta anonim tidak mendapat akses langsung ke tabel.
revoke all on table public.classes, public.students, public.quizzes, public.assignments, public.submissions from anon, authenticated;
grant select, insert, update, delete on table public.classes, public.students, public.quizzes, public.assignments to authenticated;
grant select on table public.submissions to authenticated;

-- Fungsi publik hanya mengirim soal dan pilihan, tidak pernah mengirim indeks jawaban benar.
create or replace function public.get_public_activity(p_code text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_a record;
  v_public_questions jsonb;
begin
  select a.id, a.title, a.code, a.activity_type, a.display_mode, a.instructions, a.due_at,
         c.name as class_name, q.title as quiz_title, q.questions
    into v_a
    from public.assignments a
    join public.classes c on c.id = a.class_id
    join public.quizzes q on q.id = a.quiz_id
   where a.code = upper(trim(coalesce(p_code, '')))
     and a.is_active = true;
  if not found then raise exception 'Kode aktivitas tidak ditemukan atau sudah dinonaktifkan.'; end if;
  if v_a.due_at is not null and v_a.due_at < now() then raise exception 'Waktu pengerjaan tugas ini sudah berakhir.'; end if;

  select coalesce(jsonb_agg(
      jsonb_build_object(
        'text', item.value->>'text',
        'answers', item.value->'answers',
        'seconds', coalesce(nullif(item.value->>'seconds','')::integer, 30)
      ) order by item.ordinality
    ), '[]'::jsonb)
    into v_public_questions
    from jsonb_array_elements(v_a.questions) with ordinality as item(value, ordinality);

  return jsonb_build_object(
    'id', v_a.id,
    'title', v_a.title,
    'code', v_a.code,
    'activity_type', v_a.activity_type,
    'display_mode', v_a.display_mode,
    'instructions', v_a.instructions,
    'due_at', v_a.due_at,
    'class_name', v_a.class_name,
    'quiz_title', v_a.quiz_title,
    'questions', v_public_questions
  );
end;
$$;

-- Penilaian dihitung di database agar peserta tidak perlu menerima kunci jawaban.
create or replace function public.submit_public_activity(
  p_code text,
  p_student_name text,
  p_answers jsonb,
  p_attempt_token text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_a record;
  v_score integer := 0;
  v_total integer := 0;
  v_correct integer;
  v_selected integer;
  v_item record;
  v_submission_id uuid;
  v_existing public.submissions%rowtype;
  v_name text := trim(coalesce(p_student_name, ''));
  v_token text := trim(coalesce(p_attempt_token, ''));
begin
  if length(v_name) < 1 or length(v_name) > 120 then raise exception 'Masukkan nama siswa yang valid.'; end if;
  if length(v_token) < 8 or length(v_token) > 100 then raise exception 'Token percobaan tidak valid.'; end if;
  if jsonb_typeof(p_answers) <> 'array' then raise exception 'Format jawaban tidak valid.'; end if;

  select a.id, a.due_at, q.questions into v_a
    from public.assignments a join public.quizzes q on q.id = a.quiz_id
   where a.code = upper(trim(coalesce(p_code, ''))) and a.is_active = true;
  if not found then raise exception 'Kode aktivitas tidak ditemukan atau sudah dinonaktifkan.'; end if;
  if v_a.due_at is not null and v_a.due_at < now() then raise exception 'Waktu pengerjaan tugas ini sudah berakhir.'; end if;

  v_total := jsonb_array_length(v_a.questions);
  if jsonb_array_length(p_answers) <> v_total then raise exception 'Jumlah jawaban tidak sesuai dengan jumlah soal.'; end if;

  for v_item in select item.value, item.ordinality from jsonb_array_elements(v_a.questions) with ordinality as item(value, ordinality) loop
    v_correct := coalesce(nullif(v_item.value->>'correct','')::integer, -999);
    if jsonb_typeof(p_answers -> (v_item.ordinality - 1)) = 'number' then
      v_selected := (p_answers -> (v_item.ordinality - 1))::text::integer;
    else
      v_selected := -1;
    end if;
    if v_selected = v_correct then v_score := v_score + 1; end if;
  end loop;

  insert into public.submissions(assignment_id, student_name, answers, score, total, percent, attempt_token)
  values (v_a.id, v_name, p_answers, v_score, v_total, round(v_score::numeric * 100 / greatest(v_total,1))::integer, v_token)
  on conflict (assignment_id, attempt_token) do nothing
  returning id into v_submission_id;

  if v_submission_id is null then
    select * into v_existing from public.submissions where assignment_id = v_a.id and attempt_token = v_token;
    return jsonb_build_object('saved', true, 'duplicate', true, 'score', v_existing.score, 'total', v_existing.total, 'percent', v_existing.percent, 'finished_at', v_existing.finished_at);
  end if;

  return jsonb_build_object('saved', true, 'duplicate', false, 'score', v_score, 'total', v_total,
    'percent', round(v_score::numeric * 100 / greatest(v_total,1))::integer, 'finished_at', now());
end;
$$;

revoke all on function public.get_public_activity(text) from public;
revoke all on function public.submit_public_activity(text,text,jsonb,text) from public;
grant execute on function public.get_public_activity(text) to anon, authenticated;
grant execute on function public.submit_public_activity(text,text,jsonb,text) to anon, authenticated;


-- ============================================================
-- MIGRASI FITUR KUIS TERBARU (29 November 2026)
-- Mendukung opsi 2-4, poin per soal, tujuan pembelajaran,
-- hasil telaah sesudah kirim, dan izin RPC siswa yang terbatas.
-- ============================================================

create index if not exists students_owner_id_idx on public.students(owner_id);
create index if not exists quizzes_owner_id_idx on public.quizzes(owner_id);
create index if not exists assignments_class_id_idx on public.assignments(class_id);
create index if not exists assignments_quiz_id_idx on public.assignments(quiz_id);

drop index if exists public.assignments_code_idx;
drop index if exists public.submissions_assignment_attempt_token_uidx;

create or replace function public.get_public_activity(p_code text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_a record;
  v_public_questions jsonb;
begin
  select a.id, a.title, a.code, a.activity_type, a.display_mode,
         a.instructions, a.due_at, c.name as class_name,
         q.title as quiz_title, q.questions
  into v_a
  from public.assignments a
  join public.classes c on c.id = a.class_id and c.owner_id = a.owner_id
  join public.quizzes q on q.id = a.quiz_id and q.owner_id = a.owner_id
  where upper(btrim(a.code)) = upper(btrim(coalesce(p_code, '')))
    and a.is_active = true
    and (a.due_at is null or a.due_at > now())
  limit 1;

  if not found then
    raise exception 'Kode aktivitas tidak ditemukan, tidak aktif, atau sudah melewati tenggat.';
  end if;
  if jsonb_typeof(v_a.questions) is distinct from 'array'
     or jsonb_array_length(v_a.questions) < 1 then
    raise exception 'Soal pada kuis ini belum tersedia.';
  end if;

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'text', x.question -> 'text',
      'answers', x.question -> 'answers',
      'seconds', coalesce(nullif(x.question ->> 'seconds', '')::integer, 30),
      'points', coalesce(nullif(x.question ->> 'points', '')::integer, 1)
    ) order by x.ordinality
  ), '[]'::jsonb)
  into v_public_questions
  from jsonb_array_elements(v_a.questions) with ordinality as x(question, ordinality);

  return jsonb_build_object(
    'id', v_a.id, 'title', v_a.title, 'code', v_a.code,
    'activity_type', v_a.activity_type, 'display_mode', v_a.display_mode,
    'instructions', v_a.instructions, 'due_at', v_a.due_at,
    'class_name', v_a.class_name, 'quiz_title', v_a.quiz_title,
    'questions', v_public_questions
  );
end;
$function$;

create or replace function public.submit_public_activity(
  p_code text,
  p_student_name text,
  p_answers jsonb,
  p_attempt_token text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_a record;
  v_score integer := 0;
  v_total integer := 0;
  v_question jsonb;
  v_selected_text text;
  v_correct_text text;
  v_selected integer;
  v_correct integer;
  v_option_count integer;
  v_points integer;
  v_i integer;
  v_submission_id uuid;
  v_existing public.submissions%rowtype;
  v_name text := btrim(coalesce(p_student_name, ''));
  v_token text := btrim(coalesce(p_attempt_token, ''));
  v_percent integer;
  v_review jsonb := '[]'::jsonb;
  v_is_correct boolean;
begin
  if length(v_name) < 1 or length(v_name) > 120 then
    raise exception 'Masukkan nama siswa yang valid.';
  end if;
  if length(v_token) < 16 or length(v_token) > 100 then
    raise exception 'Token percobaan tidak valid. Muat ulang halaman ulangan.';
  end if;
  if p_answers is null or jsonb_typeof(p_answers) is distinct from 'array' then
    raise exception 'Format jawaban tidak valid.';
  end if;

  select a.id, a.owner_id, a.class_id, a.due_at, q.questions
  into v_a
  from public.assignments a
  join public.classes c on c.id = a.class_id and c.owner_id = a.owner_id
  join public.quizzes q on q.id = a.quiz_id and q.owner_id = a.owner_id
  where upper(btrim(a.code)) = upper(btrim(coalesce(p_code, '')))
    and a.is_active = true
    and (a.due_at is null or a.due_at > now())
  limit 1;

  if not found then
    raise exception 'Kode aktivitas tidak ditemukan, tidak aktif, atau sudah melewati tenggat.';
  end if;
  if jsonb_typeof(v_a.questions) is distinct from 'array'
     or jsonb_array_length(v_a.questions) < 1 then
    raise exception 'Data soal tidak valid atau belum tersedia.';
  end if;

  v_i := jsonb_array_length(v_a.questions);
  if jsonb_array_length(p_answers) <> v_i then
    raise exception 'Jumlah jawaban tidak sesuai dengan jumlah soal.';
  end if;

  -- Bila daftar siswa pada kelas telah diisi, nama harus sesuai dengan daftar.
  if exists (
    select 1 from public.students s
    where s.owner_id = v_a.owner_id and s.class_id = v_a.class_id
  ) then
    select s.name into v_name
    from public.students s
    where s.owner_id = v_a.owner_id
      and s.class_id = v_a.class_id
      and lower(btrim(s.name)) = lower(v_name)
    limit 1;
    if not found then
      raise exception 'Nama siswa tidak ditemukan pada daftar kelas untuk tugas ini.';
    end if;
  end if;

  v_total := 0;
  v_score := 0;
  v_review := '[]'::jsonb;

  for v_i in 0..(jsonb_array_length(v_a.questions) - 1) loop
    v_question := v_a.questions -> v_i;

    if jsonb_typeof(v_question) is distinct from 'object'
       or jsonb_typeof(v_question -> 'answers') is distinct from 'array' then
      raise exception 'Format soal nomor % tidak valid.', v_i + 1;
    end if;

    v_option_count := jsonb_array_length(v_question -> 'answers');
    if v_option_count < 2 or v_option_count > 4 then
      raise exception 'Soal nomor % harus memiliki 2, 3, atau 4 pilihan.', v_i + 1;
    end if;

    v_correct_text := v_question ->> 'correct';
    if v_correct_text is null or v_correct_text !~ '^[0-9]+$' then
      raise exception 'Kunci jawaban soal nomor % belum valid.', v_i + 1;
    end if;
    v_correct := v_correct_text::integer;
    if v_correct < 0 or v_correct >= v_option_count then
      raise exception 'Kunci jawaban soal nomor % tidak sesuai dengan jumlah pilihan.', v_i + 1;
    end if;

    v_points := coalesce(nullif(v_question ->> 'points', '')::integer, 1);
    if v_points < 1 or v_points > 100 then
      raise exception 'Poin soal nomor % harus bilangan bulat 1 sampai 100.', v_i + 1;
    end if;
    v_total := v_total + v_points;

    v_selected_text := p_answers ->> v_i;
    v_is_correct := false;
    v_selected := -1;

    if v_selected_text is not null and v_selected_text <> '-1' then
      if v_selected_text !~ '^[0-9]+$' then
        raise exception 'Jawaban soal nomor % tidak valid.', v_i + 1;
      end if;
      v_selected := v_selected_text::integer;
      if v_selected < 0 or v_selected >= v_option_count then
        raise exception 'Pilihan jawaban soal nomor % tidak tersedia.', v_i + 1;
      end if;
      v_is_correct := (v_selected = v_correct);
      if v_is_correct then v_score := v_score + v_points; end if;
    end if;

    v_review := v_review || jsonb_build_array(
      jsonb_build_object(
        'number', v_i + 1,
        'text', coalesce(v_question ->> 'text', ''),
        'selected', v_selected,
        'correct', v_correct,
        'is_correct', v_is_correct,
        'points', v_points,
        'earned', case when v_is_correct then v_points else 0 end,
        'explanation', coalesce(v_question ->> 'explanation', ''),
        'learning_target', coalesce(v_question ->> 'learning_target', '')
      )
    );
  end loop;

  v_percent := round(v_score::numeric * 100 / greatest(v_total, 1))::integer;

  insert into public.submissions(
    assignment_id, student_name, answers, score, total, percent, attempt_token
  )
  values(v_a.id, v_name, p_answers, v_score, v_total, v_percent, v_token)
  on conflict (assignment_id, attempt_token) do nothing
  returning id into v_submission_id;

  if v_submission_id is null then
    select * into v_existing
    from public.submissions s
    where s.assignment_id = v_a.id and s.attempt_token = v_token
    limit 1;

    if not found then
      raise exception 'Pengumpulan belum dapat dipastikan. Silakan periksa riwayat ulangan.';
    end if;
    if lower(btrim(v_existing.student_name)) <> lower(btrim(v_name)) then
      raise exception 'Token percobaan sudah digunakan.';
    end if;
    if v_existing.answers is distinct from p_answers then
      raise exception 'Token percobaan ini sudah digunakan untuk jawaban yang berbeda.';
    end if;

    return jsonb_build_object(
      'saved', true, 'duplicate', true,
      'score', v_existing.score, 'total', v_existing.total,
      'percent', v_existing.percent, 'finished_at', v_existing.finished_at,
      'review', v_review
    );
  end if;

  return jsonb_build_object(
    'saved', true, 'duplicate', false,
    'score', v_score, 'total', v_total,
    'percent', v_percent, 'finished_at', now(),
    'review', v_review
  );
end;
$function$;

-- Hanya peran anon yang diperlukan untuk RPC siswa.
revoke all on function public.get_public_activity(text) from public, authenticated;
revoke all on function public.submit_public_activity(text, text, jsonb, text) from public, authenticated;
grant execute on function public.get_public_activity(text) to anon;
grant execute on function public.submit_public_activity(text, text, jsonb, text) to anon;


-- Updated public activity RPCs: student roster + short written-answer support (2026-11-30)
CREATE OR REPLACE FUNCTION public.get_public_activity(p_code text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_a record;
  v_public_questions jsonb;
  v_student_names jsonb;
begin
  select
    a.id, a.owner_id, a.class_id, a.title, a.code, a.activity_type,
    a.display_mode, a.instructions, a.due_at,
    c.name as class_name, q.title as quiz_title, q.questions
  into v_a
  from public.assignments a
  join public.classes c on c.id = a.class_id and c.owner_id = a.owner_id
  join public.quizzes q on q.id = a.quiz_id and q.owner_id = a.owner_id
  where upper(btrim(a.code)) = upper(btrim(coalesce(p_code, '')))
    and a.is_active = true
    and (a.due_at is null or a.due_at > now())
  limit 1;

  if not found then
    raise exception 'Kode aktivitas tidak ditemukan, tidak aktif, atau sudah melewati tenggat.';
  end if;

  if jsonb_typeof(v_a.questions) is distinct from 'array'
     or jsonb_array_length(v_a.questions) < 1 then
    raise exception 'Soal pada kuis ini belum tersedia.';
  end if;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'text', x.question -> 'text',
        'answer_type', case when x.question ->> 'answer_type' = 'text' then 'text' else 'choice' end,
        'answers', case when x.question ->> 'answer_type' = 'text' then '[]'::jsonb else coalesce(x.question -> 'answers', '[]'::jsonb) end,
        'seconds', coalesce(nullif(x.question ->> 'seconds', '')::integer, 30),
        'points', coalesce(nullif(x.question ->> 'points', '')::numeric, 1)
      )
      order by x.ordinality
    ),
    '[]'::jsonb
  )
  into v_public_questions
  from jsonb_array_elements(v_a.questions) with ordinality as x(question, ordinality);

  select coalesce(jsonb_agg(s.name order by lower(s.name), s.name), '[]'::jsonb)
    into v_student_names
  from public.students s
  where s.class_id = v_a.class_id and s.owner_id = v_a.owner_id;

  return jsonb_build_object(
    'id', v_a.id, 'title', v_a.title, 'code', v_a.code,
    'activity_type', v_a.activity_type, 'display_mode', v_a.display_mode,
    'instructions', v_a.instructions, 'due_at', v_a.due_at,
    'class_name', v_a.class_name, 'quiz_title', v_a.quiz_title,
    'student_names', v_student_names, 'questions', v_public_questions
  );
end;
$function$


CREATE OR REPLACE FUNCTION public.submit_public_activity(p_code text, p_student_name text, p_answers jsonb, p_attempt_token text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_a record;
  v_score integer := 0;
  v_total integer := 0;
  v_question jsonb;
  v_selected_text text;
  v_correct_text text;
  v_selected integer;
  v_correct integer;
  v_option_count integer;
  v_points integer;
  v_i integer;
  v_submission_id uuid;
  v_existing public.submissions%rowtype;
  v_name text := btrim(coalesce(p_student_name, ''));
  v_token text := btrim(coalesce(p_attempt_token, ''));
  v_percent integer;
  v_review jsonb := '[]'::jsonb;
  v_is_correct boolean;
  v_answer_type text;
begin
  if length(v_name) < 1 or length(v_name) > 120 then
    raise exception 'Pilih nama siswa yang valid.';
  end if;
  if length(v_token) < 16 or length(v_token) > 100 then
    raise exception 'Token percobaan tidak valid. Muat ulang halaman ulangan.';
  end if;
  if p_answers is null or jsonb_typeof(p_answers) is distinct from 'array' then
    raise exception 'Format jawaban tidak valid.';
  end if;

  select a.id, a.owner_id, a.class_id, a.due_at, q.questions
    into v_a
  from public.assignments a
  join public.classes c on c.id = a.class_id and c.owner_id = a.owner_id
  join public.quizzes q on q.id = a.quiz_id and q.owner_id = a.owner_id
  where upper(btrim(a.code)) = upper(btrim(coalesce(p_code, '')))
    and a.is_active = true
    and (a.due_at is null or a.due_at > now())
  limit 1;

  if not found then
    raise exception 'Kode aktivitas tidak ditemukan, tidak aktif, atau sudah melewati tenggat.';
  end if;

  if jsonb_typeof(v_a.questions) is distinct from 'array'
     or jsonb_array_length(v_a.questions) < 1 then
    raise exception 'Data soal tidak valid atau belum tersedia.';
  end if;

  v_i := jsonb_array_length(v_a.questions);
  if jsonb_array_length(p_answers) <> v_i then
    raise exception 'Jumlah jawaban tidak sesuai dengan jumlah soal.';
  end if;

  if exists (
    select 1 from public.students s
    where s.owner_id = v_a.owner_id and s.class_id = v_a.class_id
  ) then
    if not exists (
      select 1 from public.students s
      where s.owner_id = v_a.owner_id
        and s.class_id = v_a.class_id
        and lower(btrim(s.name)) = lower(v_name)
    ) then
      raise exception 'Nama siswa tidak ditemukan pada daftar kelas untuk tugas ini.';
    end if;
    select s.name into v_name
    from public.students s
    where s.owner_id = v_a.owner_id
      and s.class_id = v_a.class_id
      and lower(btrim(s.name)) = lower(v_name)
    order by s.created_at
    limit 1;
  end if;

  v_total := 0;
  v_score := 0;
  v_review := '[]'::jsonb;

  for v_i in 0..(jsonb_array_length(v_a.questions) - 1) loop
    v_question := v_a.questions -> v_i;
    if jsonb_typeof(v_question) is distinct from 'object' then
      raise exception 'Format soal nomor % tidak valid.', v_i + 1;
    end if;

    v_answer_type := coalesce(v_question ->> 'answer_type', 'choice');
    v_points := coalesce(nullif(v_question ->> 'points', '')::integer, 1);
    if v_points < 1 or v_points > 100 then
      raise exception 'Poin soal nomor % harus bilangan bulat 1 sampai 100.', v_i + 1;
    end if;
    v_total := v_total + v_points;
    v_is_correct := false;

    if v_answer_type = 'text' then
      v_correct_text := btrim(coalesce(v_question ->> 'correct_text', ''));
      if v_correct_text = '' then
        raise exception 'Kunci jawaban isian soal nomor % belum diisi guru.', v_i + 1;
      end if;
      v_selected_text := nullif(btrim(coalesce(p_answers ->> v_i, '')), '');
      if v_selected_text is not null then
        v_is_correct :=
          lower(btrim(regexp_replace(v_selected_text, '[[:space:]]+', ' ', 'g'))) =
          lower(btrim(regexp_replace(v_correct_text, '[[:space:]]+', ' ', 'g')));
      end if;

      if v_is_correct then v_score := v_score + v_points; end if;

      v_review := v_review || jsonb_build_array(
        jsonb_build_object(
          'number', v_i + 1,
          'answer_type', 'text',
          'text', coalesce(v_question ->> 'text', ''),
          'selected_text', coalesce(v_selected_text, ''),
          'correct_text', v_correct_text,
          'is_correct', v_is_correct,
          'points', v_points,
          'earned', case when v_is_correct then v_points else 0 end,
          'explanation', coalesce(v_question ->> 'explanation', ''),
          'learning_target', coalesce(v_question ->> 'learning_target', '')
        )
      );
    elsif v_answer_type = 'choice' then
      if jsonb_typeof(v_question -> 'answers') is distinct from 'array' then
        raise exception 'Pilihan jawaban soal nomor % tidak valid.', v_i + 1;
      end if;
      v_option_count := jsonb_array_length(v_question -> 'answers');
      if v_option_count < 2 or v_option_count > 4 then
        raise exception 'Soal nomor % harus memiliki 2, 3, atau 4 pilihan.', v_i + 1;
      end if;

      v_correct_text := v_question ->> 'correct';
      if v_correct_text is null or v_correct_text !~ '^[0-9]+$' then
        raise exception 'Kunci jawaban soal nomor % belum valid.', v_i + 1;
      end if;
      v_correct := v_correct_text::integer;
      if v_correct < 0 or v_correct >= v_option_count then
        raise exception 'Kunci jawaban soal nomor % tidak sesuai dengan jumlah pilihan.', v_i + 1;
      end if;

      v_selected_text := p_answers ->> v_i;
      v_selected := -1;
      if v_selected_text is not null and v_selected_text <> '-1' then
        if v_selected_text !~ '^[0-9]+$' then
          raise exception 'Jawaban soal nomor % tidak valid.', v_i + 1;
        end if;
        v_selected := v_selected_text::integer;
        if v_selected < 0 or v_selected >= v_option_count then
          raise exception 'Pilihan jawaban soal nomor % tidak tersedia.', v_i + 1;
        end if;
        v_is_correct := (v_selected = v_correct);
        if v_is_correct then v_score := v_score + v_points; end if;
      end if;

      v_review := v_review || jsonb_build_array(
        jsonb_build_object(
          'number', v_i + 1,
          'answer_type', 'choice',
          'text', coalesce(v_question ->> 'text', ''),
          'selected', v_selected,
          'correct', v_correct,
          'is_correct', v_is_correct,
          'points', v_points,
          'earned', case when v_is_correct then v_points else 0 end,
          'explanation', coalesce(v_question ->> 'explanation', ''),
          'learning_target', coalesce(v_question ->> 'learning_target', '')
        )
      );
    else
      raise exception 'Jenis jawaban soal nomor % tidak dikenal.', v_i + 1;
    end if;
  end loop;

  v_percent := round(v_score::numeric * 100 / greatest(v_total, 1))::integer;

  insert into public.submissions(
    assignment_id, student_name, answers, score, total, percent, attempt_token
  )
  values(v_a.id, v_name, p_answers, v_score, v_total, v_percent, v_token)
  on conflict (assignment_id, attempt_token) do nothing
  returning id into v_submission_id;

  if v_submission_id is null then
    select * into v_existing
    from public.submissions s
    where s.assignment_id = v_a.id and s.attempt_token = v_token
    limit 1;

    if not found then
      raise exception 'Pengumpulan belum dapat dipastikan. Silakan periksa riwayat ulangan.';
    end if;
    if lower(btrim(v_existing.student_name)) <> lower(btrim(v_name)) then
      raise exception 'Token percobaan sudah digunakan.';
    end if;

    return jsonb_build_object(
      'saved', true, 'duplicate', true,
      'score', v_existing.score, 'total', v_existing.total,
      'percent', v_existing.percent, 'finished_at', v_existing.finished_at,
      'review', v_review
    );
  end if;

  return jsonb_build_object(
    'saved', true, 'duplicate', false,
    'score', v_score, 'total', v_total, 'percent', v_percent,
    'finished_at', now(), 'review', v_review
  );
end;
$function$


revoke all on function public.get_public_activity(text) from public;
revoke all on function public.submit_public_activity(text, text, jsonb, text) from public;
grant execute on function public.get_public_activity(text) to anon, authenticated;
grant execute on function public.submit_public_activity(text, text, jsonb, text) to anon, authenticated;
notify pgrst, 'reload schema';

 
-- 2026-11-30: assignment-specific student review visibility controls.
alter table public.assignments
  add column if not exists show_correct_answers boolean not null default true,
  add column if not exists show_explanations boolean not null default true;

CREATE OR REPLACE FUNCTION public.get_public_activity(p_code text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_a record;
  v_public_questions jsonb;
  v_student_names jsonb;
begin
  select
    a.id, a.owner_id, a.class_id, a.title, a.code, a.activity_type,
    a.display_mode, a.instructions, a.due_at,
    a.show_correct_answers, a.show_explanations,
    c.name as class_name, q.title as quiz_title, q.questions
  into v_a
  from public.assignments a
  join public.classes c on c.id = a.class_id and c.owner_id = a.owner_id
  join public.quizzes q on q.id = a.quiz_id and q.owner_id = a.owner_id
  where upper(btrim(a.code)) = upper(btrim(coalesce(p_code, '')))
    and a.is_active = true
    and (a.due_at is null or a.due_at > now())
  limit 1;

  if not found then
    raise exception 'Kode aktivitas tidak ditemukan, tidak aktif, atau sudah melewati tenggat.';
  end if;

  if jsonb_typeof(v_a.questions) is distinct from 'array'
     or jsonb_array_length(v_a.questions) < 1 then
    raise exception 'Soal pada kuis ini belum tersedia.';
  end if;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'text', x.question -> 'text',
        'answer_type', case when x.question ->> 'answer_type' = 'text' then 'text' else 'choice' end,
        'answers', case when x.question ->> 'answer_type' = 'text' then '[]'::jsonb else coalesce(x.question -> 'answers', '[]'::jsonb) end,
        'seconds', coalesce(nullif(x.question ->> 'seconds', '')::integer, 30),
        'points', coalesce(nullif(x.question ->> 'points', '')::numeric, 1)
      )
      order by x.ordinality
    ),
    '[]'::jsonb
  )
  into v_public_questions
  from jsonb_array_elements(v_a.questions) with ordinality as x(question, ordinality);

  select coalesce(jsonb_agg(s.name order by lower(s.name), s.name), '[]'::jsonb)
    into v_student_names
  from public.students s
  where s.class_id = v_a.class_id and s.owner_id = v_a.owner_id;

  return jsonb_build_object(
    'id', v_a.id, 'title', v_a.title, 'code', v_a.code,
    'activity_type', v_a.activity_type, 'display_mode', v_a.display_mode,
    'instructions', v_a.instructions, 'due_at', v_a.due_at,
    'class_name', v_a.class_name, 'quiz_title', v_a.quiz_title,
    'student_names', v_student_names, 'questions', v_public_questions,
    'show_correct_answers', coalesce(v_a.show_correct_answers, true),
    'show_explanations', coalesce(v_a.show_explanations, true)
  );
end;
$function$


CREATE OR REPLACE FUNCTION public.submit_public_activity(p_code text, p_student_name text, p_answers jsonb, p_attempt_token text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_a record;
  v_score integer := 0;
  v_total integer := 0;
  v_question jsonb;
  v_selected_text text;
  v_correct_text text;
  v_selected integer;
  v_correct integer;
  v_option_count integer;
  v_points integer;
  v_i integer;
  v_submission_id uuid;
  v_existing public.submissions%rowtype;
  v_name text := btrim(coalesce(p_student_name, ''));
  v_token text := btrim(coalesce(p_attempt_token, ''));
  v_percent integer;
  v_review jsonb := '[]'::jsonb;
  v_is_correct boolean;
  v_answer_type text;
begin
  if length(v_name) < 1 or length(v_name) > 120 then
    raise exception 'Pilih nama siswa yang valid.';
  end if;
  if length(v_token) < 16 or length(v_token) > 100 then
    raise exception 'Token percobaan tidak valid. Muat ulang halaman ulangan.';
  end if;
  if p_answers is null or jsonb_typeof(p_answers) is distinct from 'array' then
    raise exception 'Format jawaban tidak valid.';
  end if;

  select a.id, a.owner_id, a.class_id, a.due_at,
         a.show_correct_answers, a.show_explanations, q.questions
    into v_a
  from public.assignments a
  join public.classes c on c.id = a.class_id and c.owner_id = a.owner_id
  join public.quizzes q on q.id = a.quiz_id and q.owner_id = a.owner_id
  where upper(btrim(a.code)) = upper(btrim(coalesce(p_code, '')))
    and a.is_active = true
    and (a.due_at is null or a.due_at > now())
  limit 1;

  if not found then
    raise exception 'Kode aktivitas tidak ditemukan, tidak aktif, atau sudah melewati tenggat.';
  end if;

  if jsonb_typeof(v_a.questions) is distinct from 'array'
     or jsonb_array_length(v_a.questions) < 1 then
    raise exception 'Data soal tidak valid atau belum tersedia.';
  end if;

  v_i := jsonb_array_length(v_a.questions);
  if jsonb_array_length(p_answers) <> v_i then
    raise exception 'Jumlah jawaban tidak sesuai dengan jumlah soal.';
  end if;

  if exists (
    select 1 from public.students s
    where s.owner_id = v_a.owner_id and s.class_id = v_a.class_id
  ) then
    if not exists (
      select 1 from public.students s
      where s.owner_id = v_a.owner_id
        and s.class_id = v_a.class_id
        and lower(btrim(s.name)) = lower(v_name)
    ) then
      raise exception 'Nama siswa tidak ditemukan pada daftar kelas untuk tugas ini.';
    end if;
    select s.name into v_name
    from public.students s
    where s.owner_id = v_a.owner_id
      and s.class_id = v_a.class_id
      and lower(btrim(s.name)) = lower(v_name)
    order by s.created_at
    limit 1;
  end if;

  v_total := 0;
  v_score := 0;
  v_review := '[]'::jsonb;

  for v_i in 0..(jsonb_array_length(v_a.questions) - 1) loop
    v_question := v_a.questions -> v_i;
    if jsonb_typeof(v_question) is distinct from 'object' then
      raise exception 'Format soal nomor % tidak valid.', v_i + 1;
    end if;

    v_answer_type := coalesce(v_question ->> 'answer_type', 'choice');
    v_points := coalesce(nullif(v_question ->> 'points', '')::integer, 1);
    if v_points < 1 or v_points > 100 then
      raise exception 'Poin soal nomor % harus bilangan bulat 1 sampai 100.', v_i + 1;
    end if;
    v_total := v_total + v_points;
    v_is_correct := false;

    if v_answer_type = 'text' then
      v_correct_text := btrim(coalesce(v_question ->> 'correct_text', ''));
      if v_correct_text = '' then
        raise exception 'Kunci jawaban isian soal nomor % belum diisi guru.', v_i + 1;
      end if;
      v_selected_text := nullif(btrim(coalesce(p_answers ->> v_i, '')), '');
      if v_selected_text is not null then
        v_is_correct :=
          lower(btrim(regexp_replace(v_selected_text, '[[:space:]]+', ' ', 'g'))) =
          lower(btrim(regexp_replace(v_correct_text, '[[:space:]]+', ' ', 'g')));
      end if;

      if v_is_correct then v_score := v_score + v_points; end if;

      v_review := v_review || jsonb_build_array(
        jsonb_build_object(
          'number', v_i + 1,
          'answer_type', 'text',
          'text', coalesce(v_question ->> 'text', ''),
          'selected_text', coalesce(v_selected_text, ''),
          'correct_text', case when coalesce(v_a.show_correct_answers, true) then v_correct_text else null end,
          'is_correct', v_is_correct,
          'points', v_points,
          'earned', case when v_is_correct then v_points else 0 end,
          'explanation', case when coalesce(v_a.show_explanations, true) then coalesce(v_question ->> 'explanation', '') else '' end,
          'learning_target', coalesce(v_question ->> 'learning_target', '')
        )
      );
    elsif v_answer_type = 'choice' then
      if jsonb_typeof(v_question -> 'answers') is distinct from 'array' then
        raise exception 'Pilihan jawaban soal nomor % tidak valid.', v_i + 1;
      end if;
      v_option_count := jsonb_array_length(v_question -> 'answers');
      if v_option_count < 2 or v_option_count > 4 then
        raise exception 'Soal nomor % harus memiliki 2, 3, atau 4 pilihan.', v_i + 1;
      end if;

      v_correct_text := v_question ->> 'correct';
      if v_correct_text is null or v_correct_text !~ '^[0-9]+$' then
        raise exception 'Kunci jawaban soal nomor % belum valid.', v_i + 1;
      end if;
      v_correct := v_correct_text::integer;
      if v_correct < 0 or v_correct >= v_option_count then
        raise exception 'Kunci jawaban soal nomor % tidak sesuai dengan jumlah pilihan.', v_i + 1;
      end if;

      v_selected_text := p_answers ->> v_i;
      v_selected := -1;
      if v_selected_text is not null and v_selected_text <> '-1' then
        if v_selected_text !~ '^[0-9]+$' then
          raise exception 'Jawaban soal nomor % tidak valid.', v_i + 1;
        end if;
        v_selected := v_selected_text::integer;
        if v_selected < 0 or v_selected >= v_option_count then
          raise exception 'Pilihan jawaban soal nomor % tidak tersedia.', v_i + 1;
        end if;
        v_is_correct := (v_selected = v_correct);
        if v_is_correct then v_score := v_score + v_points; end if;
      end if;

      v_review := v_review || jsonb_build_array(
        jsonb_build_object(
          'number', v_i + 1,
          'answer_type', 'choice',
          'text', coalesce(v_question ->> 'text', ''),
          'selected', v_selected,
          'correct', case when coalesce(v_a.show_correct_answers, true) then v_correct else null end,
          'is_correct', v_is_correct,
          'points', v_points,
          'earned', case when v_is_correct then v_points else 0 end,
          'explanation', case when coalesce(v_a.show_explanations, true) then coalesce(v_question ->> 'explanation', '') else '' end,
          'learning_target', coalesce(v_question ->> 'learning_target', '')
        )
      );
    else
      raise exception 'Jenis jawaban soal nomor % tidak dikenal.', v_i + 1;
    end if;
  end loop;

  v_percent := round(v_score::numeric * 100 / greatest(v_total, 1))::integer;

  insert into public.submissions(
    assignment_id, student_name, answers, score, total, percent, attempt_token
  )
  values(v_a.id, v_name, p_answers, v_score, v_total, v_percent, v_token)
  on conflict (assignment_id, attempt_token) do nothing
  returning id into v_submission_id;

  if v_submission_id is null then
    select * into v_existing
    from public.submissions s
    where s.assignment_id = v_a.id and s.attempt_token = v_token
    limit 1;

    if not found then
      raise exception 'Pengumpulan belum dapat dipastikan. Silakan periksa riwayat ulangan.';
    end if;
    if lower(btrim(v_existing.student_name)) <> lower(btrim(v_name)) then
      raise exception 'Token percobaan sudah digunakan.';
    end if;

    return jsonb_build_object(
      'saved', true, 'duplicate', true,
      'score', v_existing.score, 'total', v_existing.total,
      'percent', v_existing.percent, 'finished_at', v_existing.finished_at,
      'review', v_review
    );
  end if;

  return jsonb_build_object(
    'saved', true, 'duplicate', false,
    'score', v_score, 'total', v_total, 'percent', v_percent,
    'finished_at', now(), 'review', v_review
  );
end;
$function$


revoke all on function public.get_public_activity(text) from public;
grant execute on function public.get_public_activity(text) to anon, authenticated;
revoke all on function public.submit_public_activity(text, text, jsonb, text) from public;
grant execute on function public.submit_public_activity(text, text, jsonb, text) to anon, authenticated;
notify pgrst, 'reload schema';

 
-- ============================================================
-- KONTROL HASIL SISWA DAN IZIN MENGERJAKAN ULANG (30-11-2026)
-- Toggle guru disimpan pada setiap tugas. Hasil tetap tersimpan
-- di database walaupun tidak ditampilkan ke perangkat siswa.
-- ============================================================
alter table public.assignments
  add column if not exists show_results boolean not null default true,
  add column if not exists allow_retry boolean not null default true;
alter table public.assignments
  alter column allow_retry set default false;

CREATE OR REPLACE FUNCTION public.get_public_activity(p_code text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_a record;
  v_public_questions jsonb;
  v_student_names jsonb;
begin
  select
    a.id, a.owner_id, a.class_id, a.title, a.code, a.activity_type,
    a.display_mode, a.instructions, a.due_at,
    a.show_correct_answers, a.show_explanations,
    a.show_results, a.allow_retry,
    c.name as class_name, q.title as quiz_title, q.questions
  into v_a
  from public.assignments a
  join public.classes c on c.id = a.class_id and c.owner_id = a.owner_id
  join public.quizzes q on q.id = a.quiz_id and q.owner_id = a.owner_id
  where upper(btrim(a.code)) = upper(btrim(coalesce(p_code, '')))
    and a.is_active = true
    and (a.due_at is null or a.due_at > now())
  limit 1;

  if not found then
    raise exception 'Kode aktivitas tidak ditemukan, tidak aktif, atau sudah melewati tenggat.';
  end if;

  if jsonb_typeof(v_a.questions) is distinct from 'array'
     or jsonb_array_length(v_a.questions) < 1 then
    raise exception 'Soal pada kuis ini belum tersedia.';
  end if;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'text', x.question -> 'text',
        'answer_type', case when x.question ->> 'answer_type' = 'text' then 'text' else 'choice' end,
        'answers', case when x.question ->> 'answer_type' = 'text' then '[]'::jsonb else coalesce(x.question -> 'answers', '[]'::jsonb) end,
        'seconds', coalesce(nullif(x.question ->> 'seconds', '')::integer, 30),
        'points', coalesce(nullif(x.question ->> 'points', '')::numeric, 1)
      )
      order by x.ordinality
    ),
    '[]'::jsonb
  )
  into v_public_questions
  from jsonb_array_elements(v_a.questions) with ordinality as x(question, ordinality);

  select coalesce(jsonb_agg(s.name order by lower(s.name), s.name), '[]'::jsonb)
    into v_student_names
  from public.students s
  where s.class_id = v_a.class_id and s.owner_id = v_a.owner_id;

  return jsonb_build_object(
    'id', v_a.id, 'title', v_a.title, 'code', v_a.code,
    'activity_type', v_a.activity_type, 'display_mode', v_a.display_mode,
    'instructions', v_a.instructions, 'due_at', v_a.due_at,
    'class_name', v_a.class_name, 'quiz_title', v_a.quiz_title,
    'student_names', v_student_names, 'questions', v_public_questions,
    'show_correct_answers', coalesce(v_a.show_correct_answers, true),
    'show_explanations', coalesce(v_a.show_explanations, true),
    'show_results', coalesce(v_a.show_results, true),
    'allow_retry', coalesce(v_a.allow_retry, false)
  );
end;
$function$


CREATE OR REPLACE FUNCTION public.submit_public_activity(p_code text, p_student_name text, p_answers jsonb, p_attempt_token text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_a record;
  v_score integer := 0;
  v_total integer := 0;
  v_question jsonb;
  v_selected_text text;
  v_correct_text text;
  v_selected integer;
  v_correct integer;
  v_option_count integer;
  v_points integer;
  v_i integer;
  v_submission_id uuid;
  v_existing public.submissions%rowtype;
  v_name text := btrim(coalesce(p_student_name, ''));
  v_token text := btrim(coalesce(p_attempt_token, ''));
  v_percent integer;
  v_review jsonb := '[]'::jsonb;
  v_is_correct boolean;
  v_answer_type text;
begin
  if length(v_name) < 1 or length(v_name) > 120 then
    raise exception 'Pilih nama siswa yang valid.';
  end if;
  if length(v_token) < 16 or length(v_token) > 100 then
    raise exception 'Token percobaan tidak valid. Muat ulang halaman ulangan.';
  end if;
  if p_answers is null or jsonb_typeof(p_answers) is distinct from 'array' then
    raise exception 'Format jawaban tidak valid.';
  end if;

  -- Kunci baris tugas supaya dua pengiriman bersamaan tidak melewati
  -- pemeriksaan izin mengulang.
  select a.id, a.owner_id, a.class_id, a.due_at,
         a.show_correct_answers, a.show_explanations,
         a.show_results, a.allow_retry, q.questions
    into v_a
  from public.assignments a
  join public.classes c on c.id = a.class_id and c.owner_id = a.owner_id
  join public.quizzes q on q.id = a.quiz_id and q.owner_id = a.owner_id
  where upper(btrim(a.code)) = upper(btrim(coalesce(p_code, '')))
    and a.is_active = true
    and (a.due_at is null or a.due_at > now())
  limit 1
  for update of a;

  if not found then
    raise exception 'Kode aktivitas tidak ditemukan, tidak aktif, atau sudah melewati tenggat.';
  end if;

  if jsonb_typeof(v_a.questions) is distinct from 'array'
     or jsonb_array_length(v_a.questions) < 1 then
    raise exception 'Data soal tidak valid atau belum tersedia.';
  end if;

  v_i := jsonb_array_length(v_a.questions);
  if jsonb_array_length(p_answers) <> v_i then
    raise exception 'Jumlah jawaban tidak sesuai dengan jumlah soal.';
  end if;

  if exists (
    select 1 from public.students s
    where s.owner_id = v_a.owner_id and s.class_id = v_a.class_id
  ) then
    if not exists (
      select 1 from public.students s
      where s.owner_id = v_a.owner_id
        and s.class_id = v_a.class_id
        and lower(btrim(s.name)) = lower(v_name)
    ) then
      raise exception 'Nama siswa tidak ditemukan pada daftar kelas untuk tugas ini.';
    end if;
    select s.name into v_name
    from public.students s
    where s.owner_id = v_a.owner_id
      and s.class_id = v_a.class_id
      and lower(btrim(s.name)) = lower(v_name)
    order by s.created_at
    limit 1;
  end if;

  if not coalesce(v_a.allow_retry, false) and exists (
    select 1
    from public.submissions s
    where s.assignment_id = v_a.id
      and lower(btrim(s.student_name)) = lower(btrim(v_name))
      and s.attempt_token <> v_token
  ) then
    raise exception 'Kamu sudah mengerjakan tugas ini. Guru belum mengizinkan pengerjaan ulang.';
  end if;

  v_total := 0;
  v_score := 0;
  v_review := '[]'::jsonb;

  for v_i in 0..(jsonb_array_length(v_a.questions) - 1) loop
    v_question := v_a.questions -> v_i;
    if jsonb_typeof(v_question) is distinct from 'object' then
      raise exception 'Format soal nomor % tidak valid.', v_i + 1;
    end if;

    v_answer_type := coalesce(v_question ->> 'answer_type', 'choice');
    v_points := coalesce(nullif(v_question ->> 'points', '')::integer, 1);
    if v_points < 1 or v_points > 100 then
      raise exception 'Poin soal nomor % harus bilangan bulat 1 sampai 100.', v_i + 1;
    end if;
    v_total := v_total + v_points;
    v_is_correct := false;

    if v_answer_type = 'text' then
      v_correct_text := btrim(coalesce(v_question ->> 'correct_text', ''));
      if v_correct_text = '' then
        raise exception 'Kunci jawaban isian soal nomor % belum diisi guru.', v_i + 1;
      end if;
      v_selected_text := nullif(btrim(coalesce(p_answers ->> v_i, '')), '');
      if v_selected_text is not null then
        v_is_correct :=
          lower(btrim(regexp_replace(v_selected_text, '[[:space:]]+', ' ', 'g'))) =
          lower(btrim(regexp_replace(v_correct_text, '[[:space:]]+', ' ', 'g')));
      end if;

      if v_is_correct then v_score := v_score + v_points; end if;

      v_review := v_review || jsonb_build_array(
        jsonb_build_object(
          'number', v_i + 1,
          'answer_type', 'text',
          'text', coalesce(v_question ->> 'text', ''),
          'selected_text', coalesce(v_selected_text, ''),
          'correct_text', case when coalesce(v_a.show_correct_answers, true) then v_correct_text else null end,
          'is_correct', v_is_correct,
          'points', v_points,
          'earned', case when v_is_correct then v_points else 0 end,
          'explanation', case when coalesce(v_a.show_explanations, true) then coalesce(v_question ->> 'explanation', '') else '' end,
          'learning_target', coalesce(v_question ->> 'learning_target', '')
        )
      );
    elsif v_answer_type = 'choice' then
      if jsonb_typeof(v_question -> 'answers') is distinct from 'array' then
        raise exception 'Pilihan jawaban soal nomor % tidak valid.', v_i + 1;
      end if;
      v_option_count := jsonb_array_length(v_question -> 'answers');
      if v_option_count < 2 or v_option_count > 4 then
        raise exception 'Soal nomor % harus memiliki 2, 3, atau 4 pilihan.', v_i + 1;
      end if;

      v_correct_text := v_question ->> 'correct';
      if v_correct_text is null or v_correct_text !~ '^[0-9]+$' then
        raise exception 'Kunci jawaban soal nomor % belum valid.', v_i + 1;
      end if;
      v_correct := v_correct_text::integer;
      if v_correct < 0 or v_correct >= v_option_count then
        raise exception 'Kunci jawaban soal nomor % tidak sesuai dengan jumlah pilihan.', v_i + 1;
      end if;

      v_selected_text := p_answers ->> v_i;
      v_selected := -1;
      if v_selected_text is not null and v_selected_text <> '-1' then
        if v_selected_text !~ '^[0-9]+$' then
          raise exception 'Jawaban soal nomor % tidak valid.', v_i + 1;
        end if;
        v_selected := v_selected_text::integer;
        if v_selected < 0 or v_selected >= v_option_count then
          raise exception 'Pilihan jawaban soal nomor % tidak tersedia.', v_i + 1;
        end if;
        v_is_correct := (v_selected = v_correct);
        if v_is_correct then v_score := v_score + v_points; end if;
      end if;

      v_review := v_review || jsonb_build_array(
        jsonb_build_object(
          'number', v_i + 1,
          'answer_type', 'choice',
          'text', coalesce(v_question ->> 'text', ''),
          'selected', v_selected,
          'correct', case when coalesce(v_a.show_correct_answers, true) then v_correct else null end,
          'is_correct', v_is_correct,
          'points', v_points,
          'earned', case when v_is_correct then v_points else 0 end,
          'explanation', case when coalesce(v_a.show_explanations, true) then coalesce(v_question ->> 'explanation', '') else '' end,
          'learning_target', coalesce(v_question ->> 'learning_target', '')
        )
      );
    else
      raise exception 'Jenis jawaban soal nomor % tidak dikenal.', v_i + 1;
    end if;
  end loop;

  v_percent := round(v_score::numeric * 100 / greatest(v_total, 1))::integer;

  insert into public.submissions(
    assignment_id, student_name, answers, score, total, percent, attempt_token
  )
  values(v_a.id, v_name, p_answers, v_score, v_total, v_percent, v_token)
  on conflict (assignment_id, attempt_token) do nothing
  returning id into v_submission_id;

  if v_submission_id is null then
    select * into v_existing
    from public.submissions s
    where s.assignment_id = v_a.id and s.attempt_token = v_token
    limit 1;

    if not found then
      raise exception 'Pengumpulan belum dapat dipastikan. Silakan periksa riwayat ulangan.';
    end if;
    if lower(btrim(v_existing.student_name)) <> lower(btrim(v_name)) then
      raise exception 'Token percobaan sudah digunakan.';
    end if;

    if not coalesce(v_a.show_results, true) then
      return jsonb_build_object(
        'saved', true, 'duplicate', true, 'results_hidden', true,
        'finished_at', v_existing.finished_at
      );
    end if;

    return jsonb_build_object(
      'saved', true, 'duplicate', true,
      'score', v_existing.score, 'total', v_existing.total,
      'percent', v_existing.percent, 'finished_at', v_existing.finished_at,
      'review', v_review
    );
  end if;

  if not coalesce(v_a.show_results, true) then
    return jsonb_build_object(
      'saved', true, 'duplicate', false, 'results_hidden', true,
      'finished_at', now()
    );
  end if;

  return jsonb_build_object(
    'saved', true, 'duplicate', false,
    'score', v_score, 'total', v_total, 'percent', v_percent,
    'finished_at', now(), 'review', v_review
  );
end;
$function$


CREATE OR REPLACE FUNCTION public.can_student_attempt(p_code text, p_student_name text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_a record;
  v_name text := btrim(coalesce(p_student_name, ''));
begin
  if length(v_name) < 1 or length(v_name) > 120 then
    raise exception 'Pilih nama siswa yang valid.';
  end if;

  select a.id, a.owner_id, a.class_id, a.allow_retry
    into v_a
  from public.assignments a
  where upper(btrim(a.code)) = upper(btrim(coalesce(p_code, '')))
    and a.is_active = true
    and (a.due_at is null or a.due_at > now())
  limit 1;

  if not found then
    raise exception 'Tugas tidak ditemukan, tidak aktif, atau sudah melewati tenggat.';
  end if;

  if coalesce(v_a.allow_retry, false) then
    return true;
  end if;

  if exists (
    select 1 from public.students s
    where s.owner_id = v_a.owner_id and s.class_id = v_a.class_id
  ) and not exists (
    select 1 from public.students s
    where s.owner_id = v_a.owner_id
      and s.class_id = v_a.class_id
      and lower(btrim(s.name)) = lower(v_name)
  ) then
    raise exception 'Nama siswa tidak ditemukan pada daftar kelas untuk tugas ini.';
  end if;

  return not exists (
    select 1
    from public.submissions s
    where s.assignment_id = v_a.id
      and lower(btrim(s.student_name)) = lower(v_name)
  );
end;
$function$


revoke all on function public.get_public_activity(text) from public;
grant execute on function public.get_public_activity(text) to anon, authenticated;
revoke all on function public.submit_public_activity(text, text, jsonb, text) from public;
grant execute on function public.submit_public_activity(text, text, jsonb, text) to anon, authenticated;
revoke all on function public.can_student_attempt(text, text) from public;
grant execute on function public.can_student_attempt(text, text) to anon, authenticated;
notify pgrst, 'reload schema';


-- ============================================================
-- DATABASE SEKOLAH, NIS SISWA, DAN PENGATURAN JENIS KEGIATAN
-- Profil sekolah dan jenis kegiatan hanya dapat dikelola guru pemilik.
-- Password pada jenis kegiatan adalah password sementara untuk kartu,
-- bukan password akun pribadi siswa.
-- ============================================================
alter table public.students
  add column if not exists nis text not null default '';
alter table public.students
  drop constraint if exists students_nis_length_check;
alter table public.students
  add constraint students_nis_length_check check (length(btrim(nis)) <= 32);
create unique index if not exists students_owner_nis_unique
  on public.students(owner_id, lower(btrim(nis)))
  where btrim(nis) <> '';

create table if not exists public.school_profiles (
  owner_id uuid primary key references auth.users(id) on delete cascade,
  school_name text not null check (length(btrim(school_name)) between 2 and 150),
  updated_at timestamptz not null default now()
);
alter table public.school_profiles enable row level security;
drop policy if exists school_profiles_owner_all on public.school_profiles;
create policy school_profiles_owner_all on public.school_profiles
  for all to authenticated
  using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));
revoke all on table public.school_profiles from anon, authenticated;
grant select, insert, update, delete on table public.school_profiles to authenticated;

create table if not exists public.login_card_activity_types (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  activity_name text not null check (length(btrim(activity_name)) between 2 and 150),
  event_password text not null check (length(btrim(event_password)) between 1 and 80),
  session_label text not null default 'Sesi 1' check (length(btrim(session_label)) between 1 and 80),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (owner_id, activity_name)
);
create index if not exists login_card_activity_types_owner_idx
  on public.login_card_activity_types(owner_id, activity_name);
alter table public.login_card_activity_types enable row level security;
drop policy if exists login_card_activity_types_owner_all on public.login_card_activity_types;
create policy login_card_activity_types_owner_all on public.login_card_activity_types
  for all to authenticated
  using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));
revoke all on table public.login_card_activity_types from anon, authenticated;
grant select, insert, update, delete on table public.login_card_activity_types to authenticated;

-- Nama sekolah awal untuk pemilik kelas yang sudah terdaftar.
insert into public.school_profiles(owner_id, school_name)
select c.owner_id, 'SDN Barambai Kolam Kiri 5'
from public.classes c
group by c.owner_id
on conflict (owner_id) do nothing;
