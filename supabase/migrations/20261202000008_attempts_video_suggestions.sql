-- 1. Repeat practice on the same link (no new student record per attempt).
-- 2. Consent-based video recording of answers (camera + microphone).
-- 3. Answer suggestions: grammar corrections and a model answer.
-- Existing rows are untouched apart from the widened checks.

-- ---------------------------------------------------------------------------
-- 1. Attempts: max_attempts NULL means unlimited practice attempts.
-- ---------------------------------------------------------------------------
alter table public.interview_invitations drop constraint if exists interview_invitations_max_attempts_check;
alter table public.interview_invitations alter column max_attempts drop not null;
alter table public.interview_invitations alter column max_attempts set default null;
alter table public.interview_invitations add constraint interview_invitations_max_attempts_check
  check (max_attempts is null or max_attempts between 1 and 100);

-- Same as before, except: an empty or missing max_attempts now means unlimited,
-- and a limit can be up to 100.
create or replace function public.admin_create_invitation(p jsonb) returns table (id uuid, token text)
language plpgsql security definer set search_path = public, extensions, vault as $$
declare
  v_token text := public.new_invitation_token();
  v_id uuid := gen_random_uuid();
  v_secret uuid;
  v_max int := nullif(nullif(p->>'max_attempts', ''), 'unlimited')::int;
begin
  if not public.is_admin() then raise exception 'admins only'; end if;
  v_secret := vault.create_secret(v_token, 'invitation-' || v_id::text, 'Interview invitation link token', null);
  insert into public.interview_invitations (
    id, token_hash, token_secret_id, student_name, student_ref, university_id, course_id, template_id,
    question_count, ai_question_count, prep_seconds, answer_seconds, submission_mode, allow_early_submit,
    previous_qualification, expires_at, max_attempts, created_by)
  values (
    v_id, public.hash_invitation_token(v_token), v_secret,
    trim(p->>'student_name'), trim(p->>'student_ref'),
    (p->>'university_id')::uuid, (p->>'course_id')::uuid, nullif(p->>'template_id', '')::uuid,
    nullif(p->>'question_count', '')::int, nullif(p->>'ai_question_count', '')::int,
    nullif(p->>'prep_seconds', '')::int, nullif(p->>'answer_seconds', '')::int,
    nullif(p->>'submission_mode', '')::public.submission_mode, (p->>'allow_early_submit')::boolean,
    nullif(trim(p->>'previous_qualification'), ''),
    now() + make_interval(days => greatest(1, least(365, coalesce((p->>'expires_in_days')::int, 14)))),
    case when v_max is null then null else greatest(1, least(100, v_max)) end,
    auth.uid());
  return query select v_id, v_token;
end $$;

-- ---------------------------------------------------------------------------
-- 2. Video consent and video recordings.
-- ---------------------------------------------------------------------------
alter table public.interview_invitations add column if not exists video_consent boolean;
alter table public.interview_sessions add column if not exists video_consent boolean not null default false;

alter table public.interview_answer_recordings add column if not exists has_video boolean not null default false;
alter table public.interview_answer_recordings drop constraint if exists interview_answer_recordings_mime_type_check;
alter table public.interview_answer_recordings add constraint interview_answer_recordings_mime_type_check
  check (mime_type in ('audio/webm', 'audio/ogg', 'audio/mp4', 'audio/aac', 'audio/mpeg', 'audio/wav', 'video/webm', 'video/mp4'));
alter table public.interview_answer_recordings drop constraint if exists interview_answer_recordings_file_size_check;
alter table public.interview_answer_recordings add constraint interview_answer_recordings_file_size_check
  check (file_size >= 0 and file_size <= 52428800);
-- A video file is accepted only when the session has video consent.
alter table public.interview_answer_recordings drop constraint if exists interview_answer_recordings_video_mime;
alter table public.interview_answer_recordings add constraint interview_answer_recordings_video_mime
  check (has_video = (mime_type like 'video/%'));

update storage.buckets set
  file_size_limit = 52428800,
  allowed_mime_types = array['audio/webm', 'audio/ogg', 'audio/mp4', 'audio/aac', 'audio/mpeg', 'audio/wav', 'video/webm', 'video/mp4']
where id = 'interview-audio';

-- ---------------------------------------------------------------------------
-- 3. Answer suggestions (practice feedback, admin-only like the rest).
--    grammar_corrections: [{ "original": "...", "corrected": "...", "why": "..." }]
-- ---------------------------------------------------------------------------
alter table public.interview_answer_analysis
  add column if not exists grammar_corrections jsonb not null default '[]'::jsonb,
  add column if not exists improved_answer text check (improved_answer is null or char_length(improved_answer) <= 4000);
