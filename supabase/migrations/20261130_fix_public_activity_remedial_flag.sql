-- KelasCerdas patch: make sure the public activity payload selects every field it returns.
-- Fixes: record "v_a" has no field "is_remedial" when a student looks up an activity code.
CREATE OR REPLACE FUNCTION public.get_public_activity(p_code text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_a record;
  v_public_questions jsonb;
  v_student_names jsonb;
BEGIN
  SELECT
    a.id, a.owner_id, a.class_id, a.title, a.code, a.activity_type,
    a.display_mode, a.instructions, a.due_at,
    a.show_correct_answers, a.show_explanations, a.show_results, a.allow_retry,
    a.target_student_name, a.is_remedial,
    c.name AS class_name, q.title AS quiz_title, q.questions
  INTO v_a
  FROM public.assignments a
  JOIN public.classes c ON c.id = a.class_id AND c.owner_id = a.owner_id
  JOIN public.quizzes q ON q.id = a.quiz_id AND q.owner_id = a.owner_id
  WHERE upper(btrim(a.code)) = upper(btrim(coalesce(p_code, '')))
    AND a.is_active = true
    AND (a.due_at IS NULL OR a.due_at > now())
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Kode aktivitas tidak ditemukan, tidak aktif, atau sudah melewati tenggat.';
  END IF;
  IF jsonb_typeof(v_a.questions) IS DISTINCT FROM 'array'
     OR jsonb_array_length(v_a.questions) < 1 THEN
    RAISE EXCEPTION 'Soal pada kuis ini belum tersedia.';
  END IF;

  SELECT coalesce(
    jsonb_agg(jsonb_build_object(
      'text', x.question -> 'text',
      'answer_type', CASE WHEN x.question ->> 'answer_type' = 'text' THEN 'text' ELSE 'choice' END,
      'answers', CASE WHEN x.question ->> 'answer_type' = 'text' THEN '[]'::jsonb ELSE coalesce(x.question -> 'answers', '[]'::jsonb) END,
      'seconds', coalesce(nullif(x.question ->> 'seconds', '')::integer, 30),
      'points', coalesce(nullif(x.question ->> 'points', '')::numeric, 1)
    ) ORDER BY x.ordinality), '[]'::jsonb)
  INTO v_public_questions
  FROM jsonb_array_elements(v_a.questions) WITH ORDINALITY AS x(question, ordinality);

  IF v_a.target_student_name IS NOT NULL THEN
    v_student_names := jsonb_build_array(v_a.target_student_name);
  ELSE
    SELECT coalesce(jsonb_agg(s.name ORDER BY lower(s.name), s.name), '[]'::jsonb)
      INTO v_student_names
    FROM public.students s
    WHERE s.class_id = v_a.class_id AND s.owner_id = v_a.owner_id;
  END IF;

  RETURN jsonb_build_object(
    'id', v_a.id, 'title', v_a.title, 'code', v_a.code,
    'activity_type', v_a.activity_type, 'display_mode', v_a.display_mode,
    'instructions', v_a.instructions, 'due_at', v_a.due_at,
    'class_name', v_a.class_name, 'quiz_title', v_a.quiz_title,
    'student_names', v_student_names, 'questions', v_public_questions,
    'show_correct_answers', coalesce(v_a.show_correct_answers, true),
    'show_explanations', coalesce(v_a.show_explanations, true),
    'show_results', coalesce(v_a.show_results, true),
    'allow_retry', coalesce(v_a.allow_retry, false),
    'is_remedial', coalesce(v_a.is_remedial, false)
  );
END;
$function$;
