-- READ-ONLY. Run AFTER migration 009 and the content move (first admin write or `npm run backfill:cms --apply`).
-- Compares the normalized tables with the legacy whole-document row (cms_content), which every content change keeps up to date.
-- BLOCKER rows must have violations = 0.
with doc as (select data, version from public.cms_content where id = 1)
select * from (
  select 1 as n, 'BLOCKER' as severity, 'content tables are not in use yet (cms_content_state has no row; run the move first)' as check_name, (select 1 - count(*) from public.cms_content_state)::bigint as violations
  union all select 2, 'BLOCKER', 'cms_content_state.version differs from cms_content.version', (select count(*) from public.cms_content_state s, doc where s.version <> doc.version)
  union all select 3, 'BLOCKER', 'current version has no history row', (select count(*) from doc where not exists (select 1 from public.cms_content_history h where h.version = doc.version))
  union all select 4, 'BLOCKER', 'questions: document count minus table count', (select abs(jsonb_array_length(coalesce(data -> 'questions', '[]')) - (select count(*) from public.cms_questions)) from doc)
  union all select 5, 'BLOCKER', 'flashcards: document count minus table count', (select abs(jsonb_array_length(coalesce(data -> 'flashcards', '[]')) - (select count(*) from public.cms_flashcards)) from doc)
  union all select 6, 'BLOCKER', 'tips: document count minus table count', (select abs(jsonb_array_length(coalesce(data -> 'tips', '[]')) - (select count(*) from public.cms_tips)) from doc)
  union all select 7, 'BLOCKER', 'oldNew: document count minus table count', (select abs(jsonb_array_length(coalesce(data -> 'oldNew', '[]')) - (select count(*) from public.cms_old_new)) from doc)
  union all select 8, 'BLOCKER', 'acts: document count minus table count', (select abs(jsonb_array_length(coalesce(data -> 'acts', '[]')) - (select count(*) from public.cms_acts)) from doc)
  union all select 9, 'BLOCKER', 'feed: document count minus table count', (select abs(jsonb_array_length(coalesce(data -> 'feed', '[]')) - (select count(*) from public.cms_feed_items)) from doc)
  union all select 10, 'BLOCKER', 'judgments: document count minus table count', (select abs(jsonb_array_length(coalesce(data -> 'judgments', '[]')) - (select count(*) from public.cms_judgments)) from doc)
  union all select 11, 'BLOCKER', 'exams: document count minus table count', (select abs(jsonb_array_length(coalesce(data -> 'exams', '[]')) - (select count(*) from public.cms_exams)) from doc)
  union all select 12, 'BLOCKER', 'dailyQuizzes: document count minus table count', (select abs(jsonb_array_length(coalesce(data -> 'dailyQuizzes', '[]')) - (select count(*) from public.cms_daily_quizzes)) from doc)
  union all select 13, 'BLOCKER', 'link rows pointing at a missing question', (
    (select count(*) from public.cms_judgment_questions l left join public.cms_questions q on q.id = l.question_id where q.id is null)
  + (select count(*) from public.cms_exam_section_questions l left join public.cms_questions q on q.id = l.question_id where q.id is null)
  + (select count(*) from public.cms_daily_quiz_questions l left join public.cms_questions q on q.id = l.question_id where q.id is null))
  union all select 14, 'BLOCKER', 'subject "clat" is seeded', (select 1 - count(*) from public.content_subjects where id = 'clat')
  union all select 15, 'BLOCKER', 'questions with subjectId clat: document minus table', (
    select abs((select count(*) from doc, jsonb_array_elements(coalesce(data -> 'questions', '[]')) q where q ->> 'subjectId' = 'clat') - (select count(*) from public.cms_questions where subject_id = 'clat')))
  union all select 20, 'INFO', 'questions whose subject is not in content_subjects (soft reference, allowed)', (select count(*) from public.cms_questions q where q.subject_id is not null and not exists (select 1 from public.content_subjects s where s.id = q.subject_id))
  union all select 21, 'INFO', 'questions whose passage is not in content_passages (soft reference, allowed)', (select count(*) from public.cms_questions q where q.passage_id is not null and not exists (select 1 from public.content_passages s where s.id = q.passage_id))
) x order by n;
-- Exact equality of the assembled document with the stored one is checked by: node scripts/cms-document-export.js --verify
