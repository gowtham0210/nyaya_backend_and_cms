-- READ-ONLY. Run against the database BEFORE migration 010 (needs only migrations 001-009; it does NOT use any table that 010 creates).
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f backend/verification/pre-010-verify.sql
-- BLOCKER: every violations value must be 0. A row that violates a new constraint would make ordinary updates of that row fail after 010
--          (NOT VALID constraints are checked whenever a row is written) or would make the backfill itself fail. Fix the data first.
-- WILL_CHANGE: rows that 010 modifies; each one is copied to public.migration_archive_010 before it is changed. Review the numbers.
-- INFO: situations that 010 handles by design.
select * from (
  select 1 as n, 'BLOCKER' as severity, 'profiles with status deleted XOR deleted_at set (constraint user_profiles_deleted_consistent)' as check_name,
         (select count(*) from public.user_profiles where (status = 'deleted') <> (deleted_at is not null)) as violations
  union all
  select 2, 'BLOCKER', 'battle answers whose question is not the served question of that round (battle_answers_question_fk)', (
    select count(*) from public.battle_answers a join public.battles b on b.id = a.battle_id
     where jsonb_typeof(b.question_ids) is distinct from 'array' or (b.question_ids ->> (a.round::int - 1)) is distinct from a.question_id)
  union all
  select 3, 'BLOCKER', 'quiz answers whose question is not in the session question list (quiz_session_answers_question_fk)', (
    select count(*) from public.quiz_session_answers a join public.quiz_sessions s on s.id = a.session_id
     where not exists (select 1 from jsonb_array_elements_text(case when jsonb_typeof(s.question_ids) = 'array' then s.question_ids else '[]'::jsonb end) x where x = a.question_id))
  union all
  select 4, 'BLOCKER', 'exam answers whose question is not in the attempt sections (exam_attempt_answers_question_fk)', (
    select count(*) from public.exam_attempt_answers a join public.exam_attempts e on e.id = a.attempt_id
     where not exists (
       select 1 from jsonb_array_elements(case when jsonb_typeof(e.sections) = 'array' then e.sections else '[]'::jsonb end) sec
         cross join lateral jsonb_array_elements_text(case when jsonb_typeof(sec -> 'questionIds') = 'array' then sec -> 'questionIds' else '[]'::jsonb end) q
        where q = a.question_id))
  union all
  select 5, 'BLOCKER', 'league tiers of one season with different participant counts (league_season_results_tier_fk)', (
    select count(*) from (select season_id, tier_index from public.league_season_results group by 1, 2 having count(distinct participants) > 1) d)
  union all
  select 6, 'BLOCKER', 'refresh-token families used by more than one user (auth_sessions backfill)', (
    select count(*) from (select family_id from public.auth_refresh_tokens group by 1 having count(distinct user_id) > 1) d)
  union all
  select 7, 'BLOCKER', 'battles whose question_ids is not a JSON array', (select count(*) from public.battles where jsonb_typeof(question_ids) is distinct from 'array')
  union all
  select 8, 'BLOCKER', 'quiz sessions whose question_ids is not a JSON array', (select count(*) from public.quiz_sessions where jsonb_typeof(question_ids) is distinct from 'array')
  union all
  select 9, 'BLOCKER', 'served question ids that are empty or longer than 200 characters (battles, quiz sessions, exam attempts)', (
    (select count(*) from public.battles b cross join lateral jsonb_array_elements_text(case when jsonb_typeof(b.question_ids) = 'array' then b.question_ids else '[]'::jsonb end) x where char_length(x) not between 1 and 200)
  + (select count(*) from public.quiz_sessions s cross join lateral jsonb_array_elements_text(case when jsonb_typeof(s.question_ids) = 'array' then s.question_ids else '[]'::jsonb end) x where char_length(x) not between 1 and 200)
  + (select count(*) from public.exam_attempts e
       cross join lateral jsonb_array_elements(case when jsonb_typeof(e.sections) = 'array' then e.sections else '[]'::jsonb end) sec
       cross join lateral jsonb_array_elements_text(case when jsonb_typeof(sec -> 'questionIds') = 'array' then sec -> 'questionIds' else '[]'::jsonb end) x
      where char_length(x) not between 1 and 200))
  union all
  select 10, 'WILL_CHANGE', 'profiles whose goal will be set from user_settings (settings row is newer)  [archived as user_profiles/goal_id]', (
    select count(*) from public.user_profiles p join public.user_settings s on s.user_id = p.user_id where s.goal_id is distinct from p.goal_id and s.updated_at > p.updated_at)
  union all
  select 11, 'WILL_CHANGE', 'settings rows whose goal will be set from the profile  [archived as user_settings/goal_id]', (
    select count(*) from public.user_profiles p join public.user_settings s on s.user_id = p.user_id where s.goal_id is distinct from p.goal_id and not s.updated_at > p.updated_at)
  union all
  select 12, 'WILL_CHANGE', 'profiles whose e-mail will be replaced by the login e-mail  [archived as user_profiles/email]', (
    select count(*) from public.user_profiles p join public.auth_accounts a on a.user_id = p.user_id where a.email is not null and p.status <> 'deleted' and p.email is distinct from a.email)
  union all
  select 20, 'INFO', 'profiles without a settings row (goal sync does not apply)', (select count(*) from public.user_profiles p where not exists (select 1 from public.user_settings s where s.user_id = p.user_id))
  union all
  select 21, 'INFO', 'quiz sessions that list the same question more than once (kept once, first position)', (
    select count(*) from public.quiz_sessions s where (select count(*) from jsonb_array_elements_text(case when jsonb_typeof(s.question_ids) = 'array' then s.question_ids else '[]'::jsonb end))
      <> (select count(distinct x) from jsonb_array_elements_text(case when jsonb_typeof(s.question_ids) = 'array' then s.question_ids else '[]'::jsonb end) x))
  union all
  select 22, 'INFO', 'exam attempts that list a question in two sections (kept once, first section)', (
    select count(*) from public.exam_attempts e where (
      select count(*) - count(distinct x) from jsonb_array_elements(case when jsonb_typeof(e.sections) = 'array' then e.sections else '[]'::jsonb end) sec
        cross join lateral jsonb_array_elements_text(case when jsonb_typeof(sec -> 'questionIds') = 'array' then sec -> 'questionIds' else '[]'::jsonb end) x) > 0)
  union all
  select 30, 'INFO', 'row counts: user_profiles', (select count(*) from public.user_profiles)
  union all select 31, 'INFO', 'row counts: auth_refresh_tokens', (select count(*) from public.auth_refresh_tokens)
  union all select 32, 'INFO', 'row counts: battles', (select count(*) from public.battles)
  union all select 33, 'INFO', 'row counts: quiz_sessions', (select count(*) from public.quiz_sessions)
  union all select 34, 'INFO', 'row counts: exam_attempts', (select count(*) from public.exam_attempts)
  union all select 35, 'INFO', 'row counts: league_season_results', (select count(*) from public.league_season_results)
) x order by n;
