-- READ-ONLY. Run AFTER migration 010 and BEFORE any VALIDATE CONSTRAINT. BLOCKER rows must be 0 (the same conditions that VALIDATE will test).
select * from (
  select 1 as n, 'BLOCKER' as severity, 'battle answers without a served-question row' as check_name,
         (select count(*) from public.battle_answers a left join public.battle_questions q using (battle_id, round, question_id) where q.battle_id is null) as violations
  union all select 2, 'BLOCKER', 'quiz answers without a served-question row', (select count(*) from public.quiz_session_answers a left join public.quiz_session_questions q using (session_id, question_id) where q.session_id is null)
  union all select 3, 'BLOCKER', 'exam answers without an attempt-question row', (select count(*) from public.exam_attempt_answers a left join public.exam_attempt_questions q using (attempt_id, question_id) where q.attempt_id is null)
  union all select 4, 'BLOCKER', 'league results without a tier row', (select count(*) from public.league_season_results r left join public.league_season_tiers t using (season_id, tier_index, participants) where t.season_id is null)
  union all select 5, 'BLOCKER', 'refresh tokens without a session row', (select count(*) from public.auth_refresh_tokens t left join public.auth_sessions s on s.id = t.family_id where s.id is null)
  union all select 6, 'BLOCKER', 'profiles with status deleted XOR deleted_at', (select count(*) from public.user_profiles where (status = 'deleted') <> (deleted_at is not null))
  union all select 7, 'BLOCKER', 'profile goal differs from settings goal', (select count(*) from public.user_settings s join public.user_profiles p using (user_id) where s.goal_id is distinct from p.goal_id)
  union all select 8, 'BLOCKER', 'profile e-mail differs from the login e-mail', (select count(*) from public.auth_accounts a join public.user_profiles p using (user_id) where a.email is not null and p.status <> 'deleted' and p.email is distinct from a.email)
  union all select 9, 'BLOCKER', 'battles whose question list differs in length from battle_questions', (select count(*) from public.battles b where jsonb_array_length(b.question_ids) <> (select count(*) from public.battle_questions q where q.battle_id = b.id))
  union all select 10, 'BLOCKER', 'quiz sessions whose distinct question count differs from quiz_session_questions', (
    select count(*) from public.quiz_sessions s where (select count(distinct x) from jsonb_array_elements_text(s.question_ids) x) <> (select count(*) from public.quiz_session_questions q where q.session_id = s.id))
  union all select 11, 'BLOCKER', 'archive rows whose original and new value are equal (should be none)', (select count(*) from public.migration_archive_010 where original_value is not distinct from new_value)
  union all select 20, 'INFO', 'archive rows: user_profiles goal_id', (select count(*) from public.migration_archive_010 where table_name = 'user_profiles' and column_name = 'goal_id')
  union all select 21, 'INFO', 'archive rows: user_settings goal_id', (select count(*) from public.migration_archive_010 where table_name = 'user_settings' and column_name = 'goal_id')
  union all select 22, 'INFO', 'archive rows: user_profiles email', (select count(*) from public.migration_archive_010 where table_name = 'user_profiles' and column_name = 'email')
  union all select 23, 'INFO', 'constraints still NOT VALID (0 after all VALIDATE statements)', (select count(*) from pg_constraint where not convalidated and conname in (
    'battle_answers_question_fk', 'quiz_session_answers_question_fk', 'exam_attempt_answers_question_fk', 'league_season_results_tier_fk', 'auth_refresh_tokens_session_fk', 'user_profiles_deleted_consistent'))
) x order by n;
