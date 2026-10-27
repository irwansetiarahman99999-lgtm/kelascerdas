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
