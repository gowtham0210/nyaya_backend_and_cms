-- READ-ONLY. Run against the database BEFORE migration 009 (needs only migrations 001-008). One statement, one result table.
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f backend/verification/pre-009-verify.sql
-- severity BLOCKER: violations must be 0, otherwise the move into the content tables is refused (nothing is written) or would lose meaning.
-- severity INFO: counts to compare with the result of post-009-verify.sql.
with doc as (select data, version from public.cms_content where id = 1),
lst as (
  select k.key as kind, e.j
    from doc cross join (values ('questions'), ('flashcards'), ('tips'), ('feed'), ('judgments'), ('exams'), ('dailyQuizzes'), ('acts')) k(key)
   cross join lateral jsonb_array_elements(case when jsonb_typeof(doc.data -> k.key) = 'array' then doc.data -> k.key else '[]'::jsonb end) e(j)
),
refs as (
  select l.kind, l.j ->> 'id' as owner, r.v #>> '{}' as qid
    from lst l cross join lateral jsonb_array_elements(case when jsonb_typeof(l.j -> 'questionIds') = 'array' then l.j -> 'questionIds' else '[]'::jsonb end) r(v)
   where l.kind in ('judgments', 'dailyQuizzes')
  union all
  select l.kind, l.j ->> 'id', r.v #>> '{}'
    from lst l
   cross join lateral jsonb_array_elements(case when jsonb_typeof(l.j -> 'sections') = 'array' then l.j -> 'sections' else '[]'::jsonb end) s(sec)
   cross join lateral jsonb_array_elements(case when jsonb_typeof(s.sec -> 'questionIds') = 'array' then s.sec -> 'questionIds' else '[]'::jsonb end) r(v)
   where l.kind = 'exams'
)
select * from (
  select 1 as n, 'BLOCKER' as severity, 'items that are not objects or have no string id' as check_name,
         (select count(*) from lst where jsonb_typeof(j) <> 'object' or jsonb_typeof(j -> 'id') is distinct from 'string') as violations
  union all
  select 2, 'BLOCKER', 'duplicate ids inside one list', (select count(*) from (select kind, j ->> 'id' from lst group by 1, 2 having count(*) > 1) d)
  union all
  select 3, 'BLOCKER', 'questions whose answer is not an integer inside their options', (
    select count(*) from lst where kind = 'questions' and
      case when jsonb_typeof(j -> 'options') = 'array' and jsonb_typeof(j -> 'answer') = 'number'
           then not ((j ->> 'answer')::numeric = trunc((j ->> 'answer')::numeric) and (j ->> 'answer')::numeric >= 0 and (j ->> 'answer')::numeric < jsonb_array_length(j -> 'options'))
           else true end)
  union all
  select 4, 'BLOCKER', 'judgments / daily quizzes / exams that use a question id that does not exist', (select count(*) from refs where qid not in (select j ->> 'id' from lst where kind = 'questions'))
  union all
  select 5, 'BLOCKER', 'ids longer than 200 characters or empty', (select count(*) from lst where char_length(coalesce(j ->> 'id', '')) not between 1 and 200)
  union all
  select 6, 'BLOCKER', 'history newer than the current document (history version > cms_content.version)', (
    select count(*) from public.cms_content_history h, doc where h.version > doc.version)
  union all
  select 10, 'INFO', 'legacy document present (1 = yes)', (select count(*) from doc)
  union all
  select 11, 'INFO', 'legacy document version', (select coalesce(max(version), 0) from doc)
  union all
  select 12, 'INFO', 'history rows', (select count(*) from public.cms_content_history)
  union all
  select 20 + o.ord::int, 'INFO', 'items in list: ' || o.kind, (select count(*) from lst where kind = o.kind)
    from (values ('questions', 1), ('flashcards', 2), ('tips', 3), ('feed', 4), ('judgments', 5), ('exams', 6), ('dailyQuizzes', 7), ('acts', 8)) o(kind, ord)
  union all
  select 30, 'INFO', 'old-new pairs', (select case when jsonb_typeof(data -> 'oldNew') = 'array' then jsonb_array_length(data -> 'oldNew') else 0 end from doc)
  union all
  select 31, 'INFO', 'questions with subjectId "clat"', (select count(*) from lst where kind = 'questions' and j ->> 'subjectId' = 'clat')
  union all
  select 32, 'INFO', 'questions in total using any subjectId (compare with the dry-run report for unknown subjects)', (select count(*) from lst where kind = 'questions' and j ? 'subjectId')
) x order by n;
