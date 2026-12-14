// Normalized storage of the CMS document (tables created by migration 009). Pure data access: no HTTP, no authorization.
//
// The document the CMS publishes (questions, flashcards, tips, oldNew, acts, feed, judgments, exams, dailyQuizzes, featuredJudgmentId, ...)
// is stored one entity per row. `assembleDocument()` rebuilds exactly the same document, so every existing consumer (public APIs, the React CMS
// whole-document APIs, the Flutter app) sees no difference. Modeled fields are typed columns (NULL = absent); everything else, and any value of an
// unexpected type, is kept in the row's `extra` jsonb, so importing and re-assembling never loses data.
const TYPES = {
  text: { ok: (v) => typeof v === 'string', cast: 'text' },
  int: { ok: (v) => Number.isInteger(v) && Math.abs(v) <= 2147483647, cast: 'integer' },
  num: { ok: (v) => typeof v === 'number' && Number.isFinite(v), cast: 'float8' },
  bool: { ok: (v) => typeof v === 'boolean', cast: 'boolean' },
  tarr: { ok: (v) => Array.isArray(v) && v.every((x) => typeof x === 'string'), cast: 'text[]' },
};

const LINK_Q = { key: 'questionIds', flag: 'has_question_ids' };

// name = key in the document; entity = name used in the audit log and API paths; fields: documentKey -> [column, type]
const SPECS = {
  questions: {
    name: 'questions', entity: 'question', table: 'cms_questions',
    fields: { subjectId: ['subject_id', 'text'], topic: ['topic', 'text'], stem: ['stem', 'text'], options: ['options', 'tarr'], answer: ['answer', 'int'],
      explanation: ['explanation', 'text'], refs: ['refs', 'tarr'], passageId: ['passage_id', 'text'], section: ['section', 'text'], difficulty: ['difficulty', 'int'],
      chosenPct: ['chosen_pct', 'int'], memoryTrick: ['memory_trick', 'text'] },
  },
  flashcards: { name: 'flashcards', entity: 'flashcard', table: 'cms_flashcards', fields: { front: ['front', 'text'], back: ['back', 'text'], subjectId: ['subject_id', 'text'], ref: ['ref', 'text'] } },
  tips: { name: 'tips', entity: 'tip', table: 'cms_tips', fields: { title: ['title', 'text'], body: ['body', 'text'], ref: ['ref', 'text'], category: ['category', 'text'], date: ['date', 'text'], example: ['example', 'text'] } },
  oldNew: { name: 'oldNew', entity: 'old-new', table: 'cms_old_new', noId: true, fields: { oldRef: ['old_ref', 'text'], newRef: ['new_ref', 'text'], topic: ['topic', 'text'], change: ['change', 'text'] } },
  acts: {
    name: 'acts', entity: 'act', table: 'cms_acts', children: 'actSections',
    fields: { code: ['code', 'text'], title: ['title', 'text'], subtitle: ['subtitle', 'text'], year: ['year', 'int'], replaces: ['replaces', 'text'], kind: ['kind', 'text'] },
  },
  feed: {
    name: 'feed', entity: 'feed', table: 'cms_feed_items',
    fields: { kind: ['kind', 'text'], title: ['title', 'text'], summary: ['summary', 'text'], body: ['body', 'tarr'], date: ['date', 'text'], readMin: ['read_min', 'int'],
      source: ['source', 'text'], court: ['court', 'text'], tags: ['tags', 'tarr'], takeaway: ['takeaway', 'text'] },
  },
  judgments: {
    name: 'judgments', entity: 'judgment', table: 'cms_judgments', link: { ...LINK_Q, table: 'cms_judgment_questions', fk: 'judgment_id' },
    fields: { title: ['title', 'text'], court: ['court', 'text'], date: ['date', 'text'], bench: ['bench', 'text'], citation: ['citation', 'text'], summary: ['summary', 'text'],
      facts: ['facts', 'text'], issue: ['issue', 'text'], held: ['held', 'text'], whyItMatters: ['why_it_matters', 'text'], outcome: ['outcome', 'text'], readSeconds: ['read_seconds', 'int'] },
  },
  exams: {
    name: 'exams', entity: 'exam', table: 'cms_exams', children: 'examSections',
    fields: { kind: ['kind', 'text'], title: ['title', 'text'], subtitle: ['subtitle', 'text'], durationMin: ['duration_min', 'int'], instructions: ['instructions', 'tarr'],
      correctMarks: ['correct_marks', 'num'], negativeMarks: ['negative_marks', 'num'], freeToAttempt: ['free_to_attempt', 'bool'], pastPaper: ['past_paper', 'bool'], participants: ['participants', 'int'] },
  },
  dailyQuizzes: {
    name: 'dailyQuizzes', entity: 'daily-quiz', table: 'cms_daily_quizzes', link: { ...LINK_Q, table: 'cms_daily_quiz_questions', fk: 'quiz_id' },
    fields: { date: ['date', 'text'], title: ['title', 'text'], chip: ['chip', 'text'], minutes: ['minutes', 'int'], xp: ['xp', 'int'] },
  },
};
// parents before the questions they reference are deleted; questions are written first and deleted last
const WRITE_ORDER = ['questions', 'flashcards', 'tips', 'oldNew', 'acts', 'feed', 'judgments', 'exams', 'dailyQuizzes'];
const DELETE_ORDER = ['dailyQuizzes', 'judgments', 'exams', 'acts', 'feed', 'tips', 'flashcards', 'oldNew', 'questions'];
const MANAGED_KEYS = [...WRITE_ORDER, 'featuredJudgmentId'];

const ACT_SECTION_FIELDS = { number: ['number', 'text'], title: ['title', 'text'], plain: ['plain', 'text'], part: ['part', 'text'], text: ['text', 'text'], oldRef: ['old_ref', 'text'], example: ['example', 'text'], keywords: ['keywords', 'tarr'] };

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
/** Key-order independent JSON, used to compare two items. */
function canon(v) {
  if (Array.isArray(v)) return `[${v.map(canon).join(',')}]`;
  if (isObj(v)) return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canon(v[k])}`).join(',')}}`;
  return JSON.stringify(v === undefined ? null : v);
}

/** Splits an item into typed column values and the rest (`extra`). */
function split(fields, item, reserved) {
  const cols = {};
  const extra = {};
  for (const [k, v] of Object.entries(item)) {
    if (reserved.includes(k)) continue;
    const f = fields[k];
    if (f && TYPES[f[1]].ok(v)) cols[f[0]] = v; else extra[k] = v;
  }
  return { cols, extra };
}
const reservedOf = (spec) => ['id', '_rowId', ...(spec.link ? [spec.link.key] : []), ...(spec.children ? ['sections'] : [])];
const linkValid = (v) => Array.isArray(v) && v.every((x) => typeof x === 'string');

function decodeFields(fields, row) {
  const o = {};
  for (const [k, [col]] of Object.entries(fields)) if (row[col] !== null && row[col] !== undefined) o[k] = row[col];
  return Object.assign(o, row.extra || {});
}

// ---------------------------------------------------------------- reading
/** Items of one list (all, or only `ids`), in document order, with row metadata. */
async function readList(q, spec, ids = null, { children = true } = {}) {
  const idCast = spec.noId ? 'int[]' : 'text[]';
  const rows = (await q.query(`select * from public.${spec.table} where ($1::${idCast} is null or id = any($1::${idCast})) order by position, id`, [ids])).rows;
  if (!rows.length) return [];
  const parentIds = rows.map((r) => r.id);
  const linkOf = {};
  if (spec.link) {
    const links = (await q.query(`select ${spec.link.fk} as pid, question_id from public.${spec.link.table} where ${spec.link.fk} = any($1::text[]) order by ${spec.link.fk}, position`, [parentIds])).rows;
    for (const l of links) (linkOf[l.pid] = linkOf[l.pid] || []).push(l.question_id);
  }
  let secOf = {};
  if (spec.children === 'actSections' && children) {
    const secs = (await q.query('select * from public.cms_act_sections where act_id = any($1::text[]) order by act_id, position', [parentIds])).rows;
    for (const s of secs) (secOf[s.act_id] = secOf[s.act_id] || []).push({ id: s.id, ...decodeFields(ACT_SECTION_FIELDS, s) });
  } else if (spec.children === 'examSections' && children) {
    const secs = (await q.query('select * from public.cms_exam_sections where exam_id = any($1::text[]) order by exam_id, position', [parentIds])).rows;
    const qs = (await q.query('select exam_id, section_position, question_id from public.cms_exam_section_questions where exam_id = any($1::text[]) order by exam_id, section_position, position', [parentIds])).rows;
    const qOf = {};
    for (const x of qs) (qOf[`${x.exam_id}#${x.section_position}`] = qOf[`${x.exam_id}#${x.section_position}`] || []).push(x.question_id);
    for (const s of secs) {
      const sec = { ...(s.name !== null ? { name: s.name } : {}), ...(s.has_question_ids ? { questionIds: qOf[`${s.exam_id}#${s.position}`] || [] } : {}), ...(s.extra || {}) };
      (secOf[s.exam_id] = secOf[s.exam_id] || []).push(sec);
    }
  }
  return rows.map((r) => {
    const item = spec.noId ? {} : { id: r.id };
    Object.assign(item, decodeFields(spec.fields, r));
    if (spec.link && r[spec.link.flag]) item[spec.link.key] = linkOf[r.id] || [];
    if (spec.children && children) item.sections = secOf[r.id] || [];
    return { id: r.id, item, position: r.position, rowVersion: r.row_version, createdAt: r.created_at, updatedAt: r.updated_at, updatedBy: r.updated_by };
  });
}

async function getState(q) {
  const r = await q.query('select version, present_keys, extra, updated_at, updated_by from public.cms_content_state where id = 1');
  return r.rows[0] || null;
}

async function getFeatured(q) {
  const r = await q.query("select value from public.cms_settings where key = 'featuredJudgmentId'");
  return r.rows[0] ? r.rows[0].value : null;
}

/** The CMS document rebuilt from the tables, or null when the content has never been imported (the legacy document is then used). */
async function assembleDocument(q) {
  const st = await getState(q);
  if (!st) return null;
  const present = new Set(st.present_keys);
  const doc = { ...(st.extra || {}) };
  for (const key of WRITE_ORDER) {
    const items = (await readList(q, SPECS[key])).map((x) => x.item);
    if (items.length || present.has(key)) doc[key] = items;
  }
  const featured = await getFeatured(q);
  if (present.has('featuredJudgmentId') || featured) doc.featuredJudgmentId = featured || '';
  return { version: st.version, updatedAt: st.updated_at, data: doc };
}

// ---------------------------------------------------------------- writing
function parentColumns(spec) {
  const cols = Object.values(spec.fields);
  return cols;
}

/** Insert / upsert / update one parent row (without children). Returns { id, rowVersion }. */
async function writeParent(q, spec, item, position, adminId, mode) {
  const { cols, extra } = split(spec.fields, item, reservedOf(spec));
  const names = [];
  const casts = [];
  const vals = [];
  const add = (name, cast, v) => { names.push(name); casts.push(cast); vals.push(v); };
  if (!spec.noId && mode !== 'update') add('id', 'text', item.id);
  if (mode !== 'update') add('position', 'integer', position);
  for (const [col, type] of parentColumns(spec)) add(col, TYPES[type].cast, cols[col] === undefined ? null : cols[col]);
  add('extra', 'jsonb', JSON.stringify(extra));
  if (spec.link) add(spec.link.flag, 'boolean', item[spec.link.key] !== undefined);
  if (spec.children) add(spec.children === 'actSections' ? 'has_sections' : 'has_sections', 'boolean', true);
  add('updated_by', 'uuid', adminId || null);
  const ph = (i) => `$${i + 1}::${casts[i]}`;
  if (mode === 'insert' || mode === 'upsert') {
    const sets = names.filter((n) => n !== 'id' && n !== 'position' || mode === 'upsert' && n === 'position').map((n) => `${n} = excluded.${n}`);
    const conflict = mode === 'upsert' && !spec.noId ? ` on conflict (id) do update set ${sets.join(', ')}, row_version = public.${spec.table}.row_version + 1, updated_at = now()` : '';
    const r = await q.query(`insert into public.${spec.table} (${names.join(', ')}) values (${names.map((_, i) => ph(i)).join(', ')})${conflict} returning id, row_version`, vals);
    return { id: r.rows[0].id, rowVersion: r.rows[0].row_version };
  }
  // update by id (item.id for text keys, item._rowId for generated keys)
  const idVal = spec.noId ? item._rowId : item.id;
  const sets = names.map((n, i) => `${n} = ${ph(i)}`);
  const r = await q.query(
    `update public.${spec.table} set ${sets.join(', ')}, row_version = row_version + 1, updated_at = now() where id = $${names.length + 1}::${spec.noId ? 'integer' : 'text'} returning id, row_version`,
    [...vals, idVal]);
  return r.rows[0] ? { id: r.rows[0].id, rowVersion: r.rows[0].row_version } : null;
}

async function deleteChildren(q, spec, ids) {
  if (!ids.length) return;
  if (spec.link) await q.query(`delete from public.${spec.link.table} where ${spec.link.fk} = any($1::text[])`, [ids]);
  if (spec.children === 'actSections') await q.query('delete from public.cms_act_sections where act_id = any($1::text[])', [ids]);
  if (spec.children === 'examSections') await q.query('delete from public.cms_exam_sections where exam_id = any($1::text[])', [ids]);
}

/** Replaces the children (link rows or sections) of one parent. The caller has validated the item. */
async function writeChildren(q, spec, id, item) {
  await deleteChildren(q, spec, [id]);
  if (spec.link && linkValid(item[spec.link.key]) && item[spec.link.key].length) {
    await q.query(
      `insert into public.${spec.link.table} (${spec.link.fk}, position, question_id) select $1, u.ord - 1, u.qid from unnest($2::text[]) with ordinality as u(qid, ord)`,
      [id, item[spec.link.key]]);
  }
  if (spec.children === 'actSections') {
    let pos = 0;
    for (const s of item.sections || []) {
      const { cols, extra } = split(ACT_SECTION_FIELDS, s, ['id']);
      const names = ['act_id', 'id', 'position', 'extra', ...Object.values(ACT_SECTION_FIELDS).map(([c]) => c)];
      const casts = ['text', 'text', 'integer', 'jsonb', ...Object.values(ACT_SECTION_FIELDS).map(([, t]) => TYPES[t].cast)];
      const vals = [id, s.id, pos++, JSON.stringify(extra), ...Object.values(ACT_SECTION_FIELDS).map(([c]) => (cols[c] === undefined ? null : cols[c]))];
      await q.query(`insert into public.cms_act_sections (${names.join(', ')}) values (${names.map((_, i) => `$${i + 1}::${casts[i]}`).join(', ')})`, vals);
    }
  }
  if (spec.children === 'examSections') {
    let pos = 0;
    for (const s of item.sections || []) {
      const { cols, extra } = split({ name: ['name', 'text'] }, s, ['questionIds']);
      await q.query('insert into public.cms_exam_sections (exam_id, position, name, has_question_ids, extra) values ($1, $2, $3, $4, $5::jsonb)',
        [id, pos, cols.name === undefined ? null : cols.name, s.questionIds !== undefined, JSON.stringify(extra)]);
      if (linkValid(s.questionIds) && s.questionIds.length) {
        await q.query(
          'insert into public.cms_exam_section_questions (exam_id, section_position, position, question_id) select $1, $2, u.ord - 1, u.qid from unnest($3::text[]) with ordinality as u(qid, ord)',
          [id, pos, s.questionIds]);
      }
      pos++;
    }
  }
}

async function nextPosition(q, spec) {
  return (await q.query(`select coalesce(max(position) + 1, 0)::int as n from public.${spec.table}`)).rows[0].n;
}

const SETTING_FEATURED = 'featuredJudgmentId';
async function setFeatured(q, value) {
  if (value === null) await q.query('delete from public.cms_settings where key = $1', [SETTING_FEATURED]);
  else await q.query('insert into public.cms_settings (key, value) values ($1, $2) on conflict (key) do update set value = excluded.value, updated_at = now()', [SETTING_FEATURED, value]);
}

/**
 * Makes the tables equal to `doc` (whole-document semantics: items absent from the document are removed). Only rows that differ are written
 * (their row_version goes up); unchanged rows are not touched. Returns per-list counts. The caller owns the transaction and the version bump.
 */
async function importDocument(tx, doc, adminId) {
  const stats = {};
  const plan = {};
  for (const key of WRITE_ORDER) {
    const spec = SPECS[key];
    const items = Array.isArray(doc[key]) ? doc[key] : [];
    const existing = await readList(tx, spec);
    if (spec.noId) {
      const same = existing.length === items.length && existing.every((e, i) => canon(e.item) === canon(items[i]));
      plan[key] = { same, items };
      stats[key] = { total: items.length, changed: same ? 0 : items.length };
      continue;
    }
    const byId = new Map(existing.map((e) => [e.id, e]));
    const next = new Set(items.map((i) => i.id));
    const removed = existing.filter((e) => !next.has(e.id)).map((e) => e.id);
    const changed = [];
    items.forEach((item, position) => {
      const e = byId.get(item.id);
      if (!e || e.position !== position || canon(e.item) !== canon(item)) changed.push({ item, position, isNew: !e });
    });
    plan[key] = { removed, changed };
    stats[key] = { total: items.length, created: changed.filter((c) => c.isNew).length, updated: changed.filter((c) => !c.isNew).length, removed: removed.length };
  }
  // 1. detach: children of every changed/removed parent go first, so no link points at a question that is about to disappear
  for (const key of DELETE_ORDER) {
    const spec = SPECS[key];
    if (spec.noId || !(spec.link || spec.children)) continue;
    await deleteChildren(tx, spec, [...plan[key].removed, ...plan[key].changed.filter((c) => !c.isNew).map((c) => c.item.id)]);
  }
  // 2. delete removed rows (questions last)
  for (const key of DELETE_ORDER) {
    const spec = SPECS[key];
    if (spec.noId) {
      if (!plan[key].same) await tx.query(`delete from public.${spec.table}`);
    } else if (plan[key].removed.length) await tx.query(`delete from public.${spec.table} where id = any($1::text[])`, [plan[key].removed]);
  }
  // 3. write new and changed rows (questions first), then their children
  for (const key of WRITE_ORDER) {
    const spec = SPECS[key];
    if (spec.noId) {
      if (!plan[key].same) for (let i = 0; i < plan[key].items.length; i++) await writeParent(tx, spec, plan[key].items[i], i, adminId, 'insert');
      continue;
    }
    for (const c of plan[key].changed) {
      await writeParent(tx, spec, c.item, c.position, adminId, 'upsert');
      if (spec.link || spec.children) await writeChildren(tx, spec, c.item.id, c.item);
    }
  }
  // 4. document-level values
  const extra = {};
  for (const [k, v] of Object.entries(doc)) if (!MANAGED_KEYS.includes(k)) extra[k] = v;
  const present = MANAGED_KEYS.filter((k) => k in doc);
  const featured = typeof doc.featuredJudgmentId === 'string' ? doc.featuredJudgmentId : null;
  await setFeatured(tx, featured && featured !== '' ? featured : null);
  return { stats, present, extra };
}

module.exports = { SPECS, WRITE_ORDER, DELETE_ORDER, MANAGED_KEYS, TYPES, ACT_SECTION_FIELDS, canon, isObj, readList, getState, getFeatured, assembleDocument, importDocument,
  writeParent, writeChildren, deleteChildren, nextPosition, setFeatured, reservedOf };
