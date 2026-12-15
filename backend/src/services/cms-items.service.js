// Individual CMS content APIs (admin only; the routes check the role). One resource = one list of the CMS document, stored in its own tables.
// Item bodies have the SAME shape as the items inside the whole-document API (questions have `answer`, tips have `date`, ...), so the React CMS
// can use either API for the same data. Responses add `rowVersion`, `updatedAt` and `updatedBy`; these are ignored if sent back.
//
// Every write: one transaction, serialized with whole-document publishes by the same advisory lock, bumps the content version (so a stale
// whole-document save is refused), and records an audit row. Deleting an item that something still uses is refused (409).
const db = require('../config/database');
const AppError = require('../utils/AppError');
const builtin = require('../data/seed/builtin.json');
const store = require('../content/cms-store');
const { audit } = require('../utils/audit');

const { SPECS, TYPES, canon, isObj } = store;
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/;
const META_KEYS = ['rowVersion', 'updatedAt', 'updatedBy', 'createdAt'];

const RESOURCES = {
  questions: { spec: SPECS.questions, required: ['stem', 'options', 'answer'], search: ['id', 'topic', 'stem'], filters: { subjectId: 'subject_id', passageId: 'passage_id', section: 'section' } },
  flashcards: { spec: SPECS.flashcards, required: ['front', 'back'], search: ['id', 'front', 'back'], filters: { subjectId: 'subject_id' } },
  tips: { spec: SPECS.tips, required: ['title', 'body'], search: ['id', 'title', 'body'], filters: { category: 'category' } },
  'old-new': { spec: SPECS.oldNew, required: ['oldRef', 'newRef'], search: ['old_ref', 'new_ref', 'topic'], filters: {} },
  acts: { spec: SPECS.acts, required: ['code', 'title', 'sections'], search: ['id', 'code', 'title'], filters: { kind: 'kind' } },
  feed: { spec: SPECS.feed, required: ['kind', 'title'], search: ['id', 'title', 'summary'], filters: { kind: 'kind', court: 'court' } },
  judgments: { spec: SPECS.judgments, required: ['title'], search: ['id', 'title', 'citation', 'court'], filters: { court: 'court' } },
  exams: { spec: SPECS.exams, required: ['kind', 'title', 'durationMin', 'sections'], search: ['id', 'title', 'subtitle'], filters: { kind: 'kind' } },
  'daily-quizzes': { spec: SPECS.dailyQuizzes, required: ['title'], search: ['id', 'title', 'chip'], filters: { date: 'date' } },
};
const resourceOf = (name) => {
  const r = RESOURCES[name];
  if (!r) throw new AppError(`Unknown CMS resource: ${name}`, 404, 'NOT_FOUND');
  return r;
};

const escapeLike = (t) => t.replace(/[\\%_]/g, (c) => `\\${c}`);
const conflict = (msg, code, details) => new AppError(msg, 409, code, details);

// ---------------------------------------------------------------- validation
const TYPE_NAME = { text: 'a string', int: 'an integer', num: 'a number', bool: 'true or false', tarr: 'a list of strings' };

/** Pure shape check of a (possibly partial) item. Returns [{ field, message }]. */
function shapeErrors(res, item, { full }) {
  const { spec } = res;
  const errs = [];
  const bad = (field, message) => errs.push({ field, message });
  if (!isObj(item)) return [{ field: '', message: 'body must be a JSON object' }];
  const known = new Set(['id', ...Object.keys(spec.fields), ...(spec.link ? [spec.link.key] : []), ...(spec.children ? ['sections'] : [])]);
  for (const k of Object.keys(item)) if (!known.has(k)) bad(k, 'unknown field');
  if (!spec.noId && item.id !== undefined && (typeof item.id !== 'string' || !ID_RE.test(item.id))) bad('id', 'must be 1-200 letters, digits, dot, dash, underscore or colon');
  for (const [k, [, type]] of Object.entries(spec.fields)) {
    if (item[k] === undefined) continue;
    if (!TYPES[type].ok(item[k])) bad(k, `must be ${TYPE_NAME[type]}`);
    else if (type === 'text' && item[k].length > 20000) bad(k, 'is too long (20000 characters at most)');
    else if (type === 'tarr' && item[k].length > 500) bad(k, 'has too many entries (500 at most)');
  }
  if (spec.link && item[spec.link.key] !== undefined) {
    const v = item[spec.link.key];
    if (!Array.isArray(v) || !v.every((x) => typeof x === 'string') || v.length > 1000) bad(spec.link.key, 'must be a list of question ids (1000 at most)');
  }
  if (spec.children === 'actSections' && item.sections !== undefined) {
    if (!Array.isArray(item.sections) || item.sections.length > 5000) bad('sections', 'must be a list (5000 at most)');
    else {
      const seen = new Set();
      item.sections.forEach((s, i) => {
        if (!isObj(s) || typeof s.id !== 'string' || !ID_RE.test(s.id)) return bad(`sections[${i}].id`, 'needs a valid id');
        if (seen.has(s.id)) bad(`sections[${i}].id`, `duplicate section id "${s.id}"`);
        seen.add(s.id);
        const allowed = new Set(['id', ...Object.keys(store.ACT_SECTION_FIELDS)]);
        for (const [k, v] of Object.entries(s)) {
          if (!allowed.has(k)) bad(`sections[${i}].${k}`, 'unknown field');
          else if (k !== 'id' && !TYPES[store.ACT_SECTION_FIELDS[k][1]].ok(v)) bad(`sections[${i}].${k}`, `must be ${TYPE_NAME[store.ACT_SECTION_FIELDS[k][1]]}`);
        }
      });
    }
  }
  if (spec.children === 'examSections' && item.sections !== undefined) {
    if (!Array.isArray(item.sections) || !item.sections.length || item.sections.length > 50) bad('sections', 'needs 1 to 50 sections');
    else item.sections.forEach((s, i) => {
      if (!isObj(s) || typeof s.name !== 'string' || !s.name.trim()) return bad(`sections[${i}].name`, 'needs a name');
      for (const k of Object.keys(s)) if (k !== 'name' && k !== 'questionIds') bad(`sections[${i}].${k}`, 'unknown field');
      if (!Array.isArray(s.questionIds) || !s.questionIds.length || !s.questionIds.every((x) => typeof x === 'string')) bad(`sections[${i}].questionIds`, 'needs a non-empty list of question ids');
    });
  }
  if (full) for (const k of res.required) if (item[k] === undefined) bad(k, 'is required');
  if (spec === SPECS.questions) {
    if (Array.isArray(item.options) && (item.options.length < 2 || item.options.length > 10)) bad('options', 'needs 2 to 10 options');
    if (typeof item.stem === 'string' && !item.stem.trim()) bad('stem', 'must not be empty');
    if (Array.isArray(item.options) && Number.isInteger(item.answer) && (item.answer < 0 || item.answer >= item.options.length)) bad('answer', 'must be the index of one of the options');
    if (Array.isArray(item.options) && item.answer === undefined && full) bad('answer', 'is required');
  }
  if (spec === SPECS.exams) {
    if (Number.isInteger(item.durationMin) && item.durationMin <= 0) bad('durationMin', 'must be positive');
    if (typeof item.correctMarks === 'number' && item.correctMarks <= 0) bad('correctMarks', 'must be positive');
    if (typeof item.negativeMarks === 'number' && item.negativeMarks < 0) bad('negativeMarks', 'must not be negative');
  }
  return errs;
}
const invalid = (errs) => new AppError('The item is not valid', 400, 'VALIDATION_ERROR', errs.slice(0, 50));

/** Existence checks against the database for the references an item carries. Returns [{ field, message }]. */
async function referenceErrors(q, res, item, { onlyProvided = true } = {}) {
  const { spec } = res;
  const errs = [];
  const qids = [];
  if (spec.link && item[spec.link.key] !== undefined) qids.push(...item[spec.link.key].map((id) => ({ id, field: spec.link.key })));
  if (spec.children === 'examSections' && Array.isArray(item.sections)) item.sections.forEach((s, i) => (s.questionIds || []).forEach((id) => qids.push({ id, field: `sections[${i}].questionIds` })));
  if (qids.length) {
    const have = new Set((await q.query('select id from public.cms_questions where id = any($1::text[])', [[...new Set(qids.map((x) => x.id))]])).rows.map((r) => r.id));
    for (const x of qids) if (!have.has(x.id)) errs.push({ field: x.field, message: `unknown question "${x.id}"` });
  }
  if (spec === SPECS.questions || spec === SPECS.flashcards) {
    if (typeof item.subjectId === 'string') {
      const ok = (await q.query('select 1 from public.content_subjects where id = $1', [item.subjectId])).rowCount > 0 || builtin.subjects.some((s) => s.id === item.subjectId);
      if (!ok) errs.push({ field: 'subjectId', message: `unknown subject "${item.subjectId}"` });
    }
  }
  if (spec === SPECS.questions && typeof item.passageId === 'string') {
    const ok = (await q.query('select 1 from public.content_passages where id = $1', [item.passageId])).rowCount > 0 || builtin.passages.some((p) => p.id === item.passageId);
    if (!ok) errs.push({ field: 'passageId', message: `unknown passage "${item.passageId}"` });
  }
  return errs;
}

// ---------------------------------------------------------------- shared write plumbing
/** Strips response-only fields a client may echo back. Returns { item, baseVersion }. */
function cleanBody(body) {
  const item = isObj(body) ? { ...body } : body;
  let baseVersion;
  if (isObj(item)) {
    if (Number.isInteger(item.rowVersion)) baseVersion = item.rowVersion;
    for (const k of META_KEYS) delete item[k];
  }
  return { item, baseVersion };
}

/** Serialized with whole-document publishes. Brings the normalized tables into existence from the legacy document on the first write. */
async function inWrite(admin, fn) {
  return db.transaction(async (tx) => {
    await tx.query("select pg_advisory_xact_lock(hashtext('nyaya.cms_content'))");
    const who = (await tx.query('select email from public.auth_accounts where user_id = $1', [admin.id])).rows[0];
    if (!who || !who.email) throw new AppError('Admin account has no e-mail', 409, 'ADMIN_EMAIL_REQUIRED');
    let st = await store.getState(tx);
    if (!st) {
      const legacy = (await tx.query('select data, version from public.cms_content where id = 1')).rows[0];
      const imported = await store.importDocument(tx, legacy ? legacy.data : {}, admin.id);
      await tx.query(
        `insert into public.cms_content_state (id, version, present_keys, extra, updated_by) values (1, $1, $2::text[], $3::jsonb, $4)`,
        [legacy ? legacy.version : 1, imported.present, JSON.stringify(imported.extra), admin.id]);
      await auditRow(tx, admin, who.email, 'content', 'document', 'import', legacy ? legacy.version : 1, null, { source: 'legacy document', stats: imported.stats });
      // The version that was moved keeps its place in the history (a document saved by hand in the legacy table may have no history row).
      if (legacy) {
        await tx.query(
          `insert into public.cms_content_history (version, data, updated_by, updated_by_email, note) values ($1, $2::jsonb, $3, $4, $5) on conflict (version) do nothing`,
          [legacy.version, JSON.stringify(legacy.data), admin.id, who.email, 'Moved into the content tables (state before the first item edit)']);
      }
      st = await store.getState(tx);
    }
    const out = await fn(tx, who.email);
    if (out && out.noop) return { ...out, version: (await store.getState(tx)).version }; // nothing was written: no new version, no history row
    const v = (await tx.query('update public.cms_content_state set version = version + 1, updated_by = $1, updated_at = now() where id = 1 returning version', [admin.id])).rows[0].version;
    if (out && out.audit) await auditRow(tx, admin, who.email, out.audit.entity, out.audit.entityId, out.audit.action, v, out.audit.before, out.audit.after);
    await snapshot(tx, admin, who.email, v, out && out.audit);
    return { ...out, version: v };
  }).then((r) => { invalidate(); return r; });
}
/**
 * Every content change, including each item edit, leaves one history row holding the COMPLETE assembled document, and brings the legacy
 * whole-document row up to date. So history, restore and "current version" work the same for whole-document and item changes, and
 * dropping the normalized tables (rollback) loses nothing. Runs in the writer's transaction: either the edit and its snapshot exist, or neither.
 */
async function snapshot(tx, admin, email, version, a) {
  const doc = (await store.assembleDocument(tx)).data;
  const json = JSON.stringify(doc);
  const note = a ? `${a.entity} ${a.action}${a.entityId && a.entityId !== 'document' ? ` ${a.entityId}` : ''}`.slice(0, 480) : 'item edit';
  await tx.query('insert into public.cms_content_history (version, data, updated_by, updated_by_email, note) values ($1, $2::jsonb, $3, $4, $5)', [version, json, admin.id, email, note]);
  await tx.query(
    `insert into public.cms_content (id, data, version, updated_by) values (1, $1::jsonb, $2, $3)
     on conflict (id) do update set data = excluded.data, version = excluded.version, updated_by = excluded.updated_by, updated_at = now()`,
    [json, version, admin.id]);
}
const auditRow = (q, admin, email, entity, entityId, action, version, before, after) =>
  q.query('insert into public.cms_audit_log (entity, entity_id, action, actor_id, actor_email, content_version, before, after) values ($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb)',
    [entity, String(entityId), action, admin.id, email, version, before === null || before === undefined ? null : JSON.stringify(before), after === null || after === undefined ? null : JSON.stringify(after)]);

const invalidate = () => {
  try { const r = require('../repositories').contentRepository; if (r && typeof r.invalidate === 'function') r.invalidate(); } catch { /* cache only */ }
};

const view = (res, e) => {
  const o = res.spec.noId ? { id: e.id, ...e.item } : { ...e.item };
  o.rowVersion = e.rowVersion; o.updatedAt = e.updatedAt; o.updatedBy = e.updatedBy;
  return o;
};
const parseId = (res, id) => {
  if (res.spec.noId) {
    if (!/^\d{1,9}$/.test(String(id))) throw new AppError('Item not found', 404, 'NOT_FOUND');
    return Number(id);
  }
  if (typeof id !== 'string' || !id || id.length > 200) throw new AppError('Item not found', 404, 'NOT_FOUND');
  return id;
};

async function lockOne(tx, res, id) {
  const spec = res.spec;
  const r = await tx.query(`select 1 from public.${spec.table} where id = $1::${spec.noId ? 'integer' : 'text'} for update`, [id]);
  if (!r.rowCount) throw new AppError(`${spec.entity} not found: ${id}`, 404, 'NOT_FOUND');
  return (await store.readList(tx, spec, [id]))[0];
}
/**
 * Version protection is mandatory for every change of an EXISTING item: the caller must say which rowVersion it last saw (If-Match header, or
 * `rowVersion` in a PUT/PATCH body). Missing: 428. Stale: 409 with the current item, so nobody overwrites someone else's edit by accident.
 * (Whole-document PUT /admin/cms/content keeps its optional baseVersion: that is the contract the React CMS already uses.)
 */
const versionError = (e, base) => {
  if (base === undefined) return new AppError('Send the rowVersion you last saw (If-Match header or rowVersion in the body). Read the item first.', 428, 'PRECONDITION_REQUIRED');
  if (e.rowVersion !== base) return conflict('Someone else changed this item. Reload it before saving.', 'VERSION_CONFLICT', { currentRowVersion: e.rowVersion, current: e.item });
  return null;
};
const checkVersion = (e, base) => { const err = versionError(e, base); if (err) throw err; };

// ---------------------------------------------------------------- reads
async function list(name, { limit, offset, q, sort, order, filters = {} }) {
  const res = resourceOf(name);
  const spec = res.spec;
  const params = [];
  const where = [];
  for (const [k, col] of Object.entries(res.filters)) if (filters[k] !== undefined) { params.push(filters[k]); where.push(`${col} = $${params.length}`); }
  if (q) { params.push(`%${escapeLike(q)}%`); where.push(`(${res.search.map((c) => `${c === 'id' && spec.noId ? 'id::text' : c} ilike $${params.length}`).join(' or ')})`); }
  const dir = order === 'desc' ? 'desc' : 'asc';
  const orderBy = sort === 'updatedAt' ? `updated_at ${dir}, id` : sort === 'id' ? `id ${dir}` : `position ${dir}, id`;
  params.push(limit, offset);
  const rows = (await db.query(
    `select id, count(*) over ()::int as total from public.${spec.table} ${where.length ? `where ${where.join(' and ')}` : ''} order by ${orderBy} limit $${params.length - 1} offset $${params.length}`, params)).rows;
  const total = rows[0] ? rows[0].total : (await db.query(`select count(*)::int as n from public.${spec.table} ${where.length ? `where ${where.join(' and ')}` : ''}`, params.slice(0, params.length - 2))).rows[0].n;
  const withKids = !spec.children; // acts and exams list without their sections (use the single-item call)
  const items = await store.readList(db, spec, rows.map((r) => r.id).length ? rows.map((r) => r.id) : [], { children: withKids || false });
  const byId = new Map(items.map((e) => [e.id, e]));
  return { total, items: rows.map((r) => view(res, byId.get(r.id))) };
}

async function get(name, id) {
  const res = resourceOf(name);
  const e = (await store.readList(db, res.spec, [parseId(res, id)]))[0];
  if (!e) throw new AppError(`${res.spec.entity} not found: ${id}`, 404, 'NOT_FOUND');
  return view(res, e);
}

// ---------------------------------------------------------------- create / replace / patch / delete
async function insertItem(tx, res, item, admin) {
  const spec = res.spec;
  if (!spec.noId && (await tx.query(`select 1 from public.${spec.table} where id = $1`, [item.id])).rowCount) throw conflict(`${spec.entity} "${item.id}" already exists`, 'ALREADY_EXISTS');
  const w = await store.writeParent(tx, spec, item, await store.nextPosition(tx, spec), admin.id, 'insert');
  if (spec.link || spec.children) await store.writeChildren(tx, spec, w.id, item);
  return w;
}

async function create(admin, name, body) {
  const res = resourceOf(name);
  const { item } = cleanBody(body);
  if (!res.spec.noId && isObj(item) && item.id === undefined) throw invalid([{ field: 'id', message: 'is required' }]);
  const errs = shapeErrors(res, item, { full: true });
  if (errs.length) throw invalid(errs);
  const out = await inWrite(admin, async (tx) => {
    const refs = await referenceErrors(tx, res, item);
    if (refs.length) throw new AppError('The item refers to content that does not exist', 400, 'UNKNOWN_REFERENCE', refs);
    const w = await insertItem(tx, res, item, admin);
    const e = (await store.readList(tx, res.spec, [w.id]))[0];
    return { e, audit: { entity: res.spec.entity, entityId: w.id, action: 'create', before: null, after: e.item } };
  });
  audit(`cms.${res.spec.entity}.create`, admin.id, String(out.e.id));
  return view(res, out.e);
}

async function replace(admin, name, id, body, { patch = false, ifMatch } = {}) {
  const res = resourceOf(name);
  const pid = parseId(res, id);
  const { item: given, baseVersion } = cleanBody(body);
  if (!isObj(given)) throw invalid([{ field: '', message: 'body must be a JSON object' }]);
  if (!res.spec.noId && given.id !== undefined && given.id !== pid) throw invalid([{ field: 'id', message: 'cannot be changed' }]);
  delete given.id;
  const base = ifMatch !== undefined ? ifMatch : baseVersion;
  // Shape of what was provided (PUT: the whole item; PATCH: only the provided fields)
  const errs = shapeErrors(res, patch ? stripNulls(given) : given, { full: !patch });
  if (errs.length) throw invalid(errs);
  const out = await inWrite(admin, async (tx) => {
    const cur = await lockOne(tx, res, pid);
    checkVersion(cur, base);
    let next;
    if (patch) {
      next = { ...cur.item };
      for (const [k, v] of Object.entries(given)) { if (v === null) delete next[k]; else next[k] = v; }
      const cross = shapeErrors(res, next, { full: false }).filter((e2) => given[e2.field.split('[')[0]] !== undefined || ['answer', 'options'].includes(e2.field));
      if (cross.length) throw invalid(cross);
    } else next = given;
    const refs = await referenceErrors(tx, res, patch ? given : next);
    if (refs.length) throw new AppError('The item refers to content that does not exist', 400, 'UNKNOWN_REFERENCE', refs);
    if (!res.spec.noId) next.id = pid; else next._rowId = pid;
    const holder = res.spec.noId ? { ...next } : next;
    await store.writeParent(tx, res.spec, holder, cur.position, admin.id, 'update');
    if (res.spec.link || res.spec.children) await store.writeChildren(tx, res.spec, pid, holder);
    const e = (await store.readList(tx, res.spec, [pid]))[0];
    return { e, audit: { entity: res.spec.entity, entityId: pid, action: 'update', before: cur.item, after: e.item } };
  });
  audit(`cms.${res.spec.entity}.update`, admin.id, String(pid));
  return view(res, out.e);
}
const stripNulls = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null));

async function remove(admin, name, id, { ifMatch, force } = {}) {
  const res = resourceOf(name);
  const pid = parseId(res, id);
  const out = await inWrite(admin, async (tx) => {
    const cur = await lockOne(tx, res, pid);
    checkVersion(cur, ifMatch);
    const u = await usage(tx, res, pid, cur.item);
    if (u.learner.length) throw conflict(`This ${res.spec.entity} is part of learner history and cannot be deleted`, 'HAS_LEARNER_HISTORY', { usedBy: u.learner });
    if (u.content.length) {
      const detachable = res.spec === SPECS.questions && force === 'detach' && u.content.every((c) => c.type !== 'exam');
      if (!detachable) throw conflict(`This ${res.spec.entity} is still used by other content`, 'REFERENCED', { usedBy: u.content });
      await tx.query('delete from public.cms_judgment_questions where question_id = $1', [pid]);
      await tx.query('delete from public.cms_daily_quiz_questions where question_id = $1', [pid]);
    }
    await tx.query(`delete from public.${res.spec.table} where id = $1::${res.spec.noId ? 'integer' : 'text'}`, [pid]);
    return { audit: { entity: res.spec.entity, entityId: pid, action: 'delete', before: cur.item, after: u.content.length ? { detachedFrom: u.content } : null } };
  });
  audit(`cms.${res.spec.entity}.delete`, admin.id, String(pid));
  return { id: pid, deleted: true, version: out.version };
}

// ---------------------------------------------------------------- usage (what blocks a delete)
async function usage(q, res, id, item) {
  const content = [];
  const learner = [];
  const count = async (sql, params) => (await q.query(sql, params)).rows[0].n;
  const lib = async (type, ids) => (ids.length ? count('select (select count(*) from public.saved_items where item_type = $1 and item_id = any($2::text[]))::int + (select count(*) from public.read_items where item_type = $1 and item_id = any($2::text[]))::int as n', [type, ids]) : 0);
  const spec = res.spec;
  if (spec === SPECS.questions) {
    for (const [type, sql] of [
      ['exam', 'select distinct exam_id as id from public.cms_exam_section_questions where question_id = $1'],
      ['judgment', 'select distinct judgment_id as id from public.cms_judgment_questions where question_id = $1'],
      ['daily-quiz', 'select distinct quiz_id as id from public.cms_daily_quiz_questions where question_id = $1']]) {
      for (const r of (await q.query(sql, [id])).rows) content.push({ type, id: r.id });
    }
    const n = {
      saved: await lib('question', [id]),
      quizAnswers: await count('select count(*)::int as n from public.quiz_session_answers where question_id = $1', [id]),
      examAnswers: await count('select count(*)::int as n from public.exam_attempt_answers where question_id = $1', [id]),
      battleAnswers: await count('select count(*)::int as n from public.battle_answers where question_id = $1', [id]),
      // questions that were served but not (yet) answered are history too
      quizServed: await count('select count(*)::int as n from public.quiz_session_questions where question_id = $1', [id]),
      examServed: await count('select count(*)::int as n from public.exam_attempt_questions where question_id = $1', [id]),
      battleServed: await count('select count(*)::int as n from public.battle_questions where question_id = $1', [id]),
    };
    for (const [k, v] of Object.entries(n)) if (v) learner.push({ type: k, count: v });
  } else if (spec === SPECS.judgments) {
    if ((await store.getFeatured(q)) === id) content.push({ type: 'setting', id: 'featuredJudgmentId' });
    const n = await lib('judgment', [id]);
    if (n) learner.push({ type: 'library', count: n });
  } else if (spec === SPECS.tips) {
    const n = await lib('tip', [id]); if (n) learner.push({ type: 'library', count: n });
  } else if (spec === SPECS.feed) {
    const n = await lib('feed', [id]); if (n) learner.push({ type: 'library', count: n });
  } else if (spec === SPECS.acts) {
    const n = await lib('law', (item.sections || []).map((s) => s.id)); if (n) learner.push({ type: 'library', count: n });
  } else if (spec === SPECS.exams) {
    const n = await count('select count(*)::int as n from public.exam_attempts where exam_id = $1', [id]); if (n) learner.push({ type: 'exam-attempts', count: n });
  }
  return { content, learner };
}

async function getUsage(name, id) {
  const res = resourceOf(name);
  const pid = parseId(res, id);
  const e = (await store.readList(db, res.spec, [pid]))[0];
  if (!e) throw new AppError(`${res.spec.entity} not found: ${id}`, 404, 'NOT_FOUND');
  const u = await usage(db, res, pid, e.item);
  return { id: pid, ...u, deletable: !u.content.length && !u.learner.length };
}

// ---------------------------------------------------------------- bulk upsert
// One request = one transaction = one content version (or none when nothing was written). Modes:
//   atomic (default): any invalid or refused item fails the whole request, nothing is saved.
//   partial (?partial=true): valid items are saved, every other item is reported with its reason.
// Response (all modes): { success, mode, total, created, updated, skipped, failed, errors, results, version }.
// `results` has one entry per submitted item: { index, id, status: created|updated|skipped|failed, reason?, code?, errors? }.
const MAX_BULK = 500;
const itemsOf = (body, key = 'items') => {
  if (!isObj(body) || !Array.isArray(body[key]) || !body[key].length || body[key].length > MAX_BULK) throw invalid([{ field: key, message: `needs 1 to ${MAX_BULK} items` }]);
  return body[key];
};
const newAcc = () => ({ created: 0, updated: 0, skipped: 0, errors: [], results: [] });
const refuse = (acc, code = 'VALIDATION_ERROR') => new AppError('Some items are not valid; nothing was saved', 400, code, { errors: acc.errors.slice(0, 50), errorCount: acc.errors.length });
function fail(acc, index, id, errors, code) {
  const entry = { index, ...(id !== undefined ? { id } : {}), errors: errors.slice(0, 10), ...(code ? { code } : {}) };
  acc.errors.push(entry);
  acc.results.push({ ...entry, status: 'failed', reason: errors[0] ? `${errors[0].field ? `${errors[0].field}: ` : ''}${errors[0].message}` : 'invalid' });
}
const skip = (acc, index, id, reason) => { acc.skipped++; acc.results.push({ index, ...(id !== undefined ? { id } : {}), status: 'skipped', reason }); };
const summary = (acc, total, version, mode) => {
  acc.results.sort((a, b) => a.index - b.index);
  return { success: acc.errors.length === 0, mode, total, created: acc.created, updated: acc.updated, skipped: acc.skipped, failed: acc.errors.length, errors: acc.errors, results: acc.results, version };
};

/** Shape checks that need no database. Fills acc with failures; returns the items that may go on. */
function prepareItems(res, raw, acc) {
  const prepared = [];
  const ids = new Set();
  raw.forEach((r, index) => {
    const { item: cleaned, baseVersion } = cleanBody(r);
    // null = "not set" (the CMS document carries nulls such as passageId: null); the item is stored without the field
    const item = isObj(cleaned) ? Object.fromEntries(Object.entries(cleaned).filter(([, v]) => v !== null)) : cleaned;
    const errs = isObj(item) && !res.spec.noId && item.id === undefined ? [{ field: 'id', message: 'is required' }] : shapeErrors(res, item, { full: true });
    if (!errs.length) {
      const key = res.spec.noId ? canon(item) : item.id;
      if (ids.has(key)) errs.push(res.spec.noId ? { field: '', message: 'duplicate record in this request' } : { field: 'id', message: `duplicate id "${item.id}" in this request` });
      ids.add(key);
    }
    if (errs.length) fail(acc, index, isObj(item) ? item.id : undefined, errs); else prepared.push({ index, item, baseVersion });
  });
  return prepared;
}

/** Writes the prepared items inside the caller's transaction. Atomic: throws on the first refusal. Partial: records it and goes on. */
async function applyItems(tx, admin, res, prepared, acc, partial, trust = false) {
  const good = [];
  for (const p of prepared) {
    const refs = await referenceErrors(tx, res, p.item);
    if (refs.length) fail(acc, p.index, p.item.id, refs, 'UNKNOWN_REFERENCE'); else good.push(p);
  }
  if (acc.errors.length && !partial) throw refuse(acc, 'UNKNOWN_REFERENCE');
  const existingNoId = res.spec.noId ? new Set((await store.readList(tx, res.spec)).map((e) => canon(e.item))) : null;
  for (const p of good) {
    if (res.spec.noId) {
      if (existingNoId.has(canon(p.item))) { skip(acc, p.index, undefined, 'duplicate: the same record already exists'); continue; }
      await insertItem(tx, res, p.item, admin);
      acc.created++; acc.results.push({ index: p.index, status: 'created' });
      continue;
    }
    const exists = (await tx.query(`select 1 from public.${res.spec.table} where id = $1 for update`, [p.item.id])).rowCount > 0;
    if (!exists) { await insertItem(tx, res, p.item, admin); acc.created++; acc.results.push({ index: p.index, id: p.item.id, status: 'created' }); continue; }
    const cur = (await store.readList(tx, res.spec, [p.item.id]))[0];
    // identical content = nothing to do (a retried import after a lost response lands here, whatever rowVersion it carries)
    if (canon(cur.item) === canon(p.item)) { skip(acc, p.index, p.item.id, 'unchanged: identical to the stored item'); continue; }
    // an item that already exists is changed only with the rowVersion the caller saw (428 if missing, 409 if stale)
    const verr = trust ? null : versionError(cur, p.baseVersion);
    if (verr) {
      if (!partial) throw new AppError(`${verr.message} (item ${p.item.id}); nothing was saved`, verr.statusCode, verr.code, { index: p.index, id: p.item.id, ...(verr.details || {}) });
      fail(acc, p.index, p.item.id, [{ field: 'rowVersion', message: verr.message }], verr.code);
      continue;
    }
    await store.writeParent(tx, res.spec, p.item, cur.position, admin.id, 'update');
    if (res.spec.link || res.spec.children) await store.writeChildren(tx, res.spec, p.item.id, p.item);
    acc.updated++; acc.results.push({ index: p.index, id: p.item.id, status: 'updated' });
  }
}

// trust = true is for file uploads: an Excel file carries no rowVersions, so rows with an existing id replace the stored item as it is now (inside the transaction).
async function bulk(admin, name, body, { partial = false, trust = false } = {}) {
  const res = resourceOf(name);
  const raw = itemsOf(body);
  const acc = newAcc();
  let qAcc = null;
  let qRaw = [];
  let qPrepared = [];
  // An exam import may bring the questions it uses: they are created in the same transaction, before the exams.
  if (name === 'exams' && body.questions !== undefined) {
    qRaw = itemsOf(body, 'questions');
    qAcc = newAcc();
    qPrepared = prepareItems(RESOURCES.questions, qRaw, qAcc);
  }
  const prepared = prepareItems(res, raw, acc);
  if ((acc.errors.length || (qAcc && qAcc.errors.length)) && !partial) {
    const all = { errors: [...(qAcc ? qAcc.errors.map((e) => ({ ...e, resource: 'questions' })) : []), ...acc.errors] };
    throw refuse(all);
  }
  const done = await inWrite(admin, async (tx) => {
    if (qAcc) await applyItems(tx, admin, RESOURCES.questions, qPrepared, qAcc, partial, trust);
    await applyItems(tx, admin, res, prepared, acc, partial, trust);
    const written = acc.created + acc.updated + (qAcc ? qAcc.created + qAcc.updated : 0);
    if (!written) return { noop: true };
    return { audit: { entity: res.spec.entity, entityId: 'bulk', action: 'import', before: null, after: { created: acc.created, updated: acc.updated, skipped: acc.skipped, failed: acc.errors.length, ...(qAcc ? { questionsCreated: qAcc.created, questionsUpdated: qAcc.updated } : {}) } } };
  });
  audit(`cms.${res.spec.entity}.bulk`, admin.id, null, { created: acc.created, updated: acc.updated });
  const out = summary(acc, raw.length, done.version, partial ? 'partial' : 'atomic');
  if (qAcc) {
    const q = summary(qAcc, qRaw.length, done.version, partial ? 'partial' : 'atomic');
    out.questions = { total: q.total, created: q.created, updated: q.updated, skipped: q.skipped, failed: q.failed, errors: q.errors, results: q.results };
    out.success = out.success && q.success;
  }
  return out;
}

// ---------------------------------------------------------------- bulk act sections ("laws")
// Items: { actId, rowVersion?, section: { id, number, title, ... } }. A section edit is an edit of its act, so existing sections are changed
// only with the act's rowVersion; new sections of an existing act need it too (the act changes). Several items may target one act.
async function bulkActSections(admin, body, { partial = false, trust = false } = {}) {
  const raw = itemsOf(body);
  const acts = RESOURCES.acts;
  const acc = newAcc();
  const prepared = [];
  const seen = new Set();
  raw.forEach((r, index) => {
    const { item, baseVersion } = cleanBody(r);
    const errs = [];
    if (!isObj(item)) errs.push({ field: '', message: 'item must be a JSON object' });
    else {
      if (typeof item.actId !== 'string' || !item.actId) errs.push({ field: 'actId', message: 'is required' });
      if (!isObj(item.section)) errs.push({ field: 'section', message: 'is required' });
      else {
        for (const e of shapeErrors(acts, { sections: [item.section] }, { full: false })) errs.push({ ...e, field: e.field.replace(/^sections\[0\]/, 'section') });
        const k = `${item.actId}#${item.section.id}`;
        if (!errs.length) { if (seen.has(k)) errs.push({ field: 'section.id', message: `duplicate section "${item.section.id}" for act "${item.actId}" in this request` }); seen.add(k); }
      }
      for (const k of Object.keys(item)) if (!['actId', 'section'].includes(k)) errs.push({ field: k, message: 'unknown field' });
    }
    const id = isObj(item) && isObj(item.section) ? item.section.id : undefined;
    if (errs.length) fail(acc, index, id, errs); else prepared.push({ index, actId: item.actId, section: item.section, baseVersion, id });
  });
  if (acc.errors.length && !partial) throw refuse(acc);
  const done = await inWrite(admin, async (tx) => {
    const byAct = new Map();
    for (const p of prepared) { if (!byAct.has(p.actId)) byAct.set(p.actId, []); byAct.get(p.actId).push(p); }
    for (const [actId, list] of byAct) {
      const locked = (await tx.query('select 1 from public.cms_acts where id = $1 for update', [actId])).rowCount > 0;
      if (!locked) { for (const p of list) fail(acc, p.index, p.id, [{ field: 'actId', message: `unknown act "${actId}"` }], 'UNKNOWN_REFERENCE'); continue; }
      const cur = (await store.readList(tx, acts.spec, [actId]))[0];
      const sections = cur.item.sections.map((s) => ({ ...s }));
      const plan = [];
      for (const p of list) {
        const i = sections.findIndex((s) => s.id === p.section.id);
        if (i >= 0 && canon(sections[i]) === canon(p.section)) skip(acc, p.index, p.id, 'unchanged: identical to the stored section');
        else plan.push({ p, i });
      }
      if (!plan.length) continue;
      const bases = [...new Set(plan.map((x) => x.p.baseVersion).filter((v) => v !== undefined))];
      const base = bases.length === 1 ? bases[0] : undefined;
      const verr = trust ? null : bases.length > 1 ? new AppError('Items of one act carry different rowVersions', 400, 'VALIDATION_ERROR') : versionError(cur, base);
      if (verr) {
        if (!partial) throw new AppError(`${verr.message} (act ${actId}); nothing was saved`, verr.statusCode, verr.code, { actId, ...(verr.details || {}) });
        for (const { p } of plan) fail(acc, p.index, p.id, [{ field: 'rowVersion', message: verr.message }], verr.code);
        continue;
      }
      for (const { p, i } of plan) { if (i >= 0) sections[i] = p.section; else sections.push(p.section); }
      const next = { ...cur.item, id: actId, sections };
      await store.writeParent(tx, acts.spec, next, cur.position, admin.id, 'update');
      await store.writeChildren(tx, acts.spec, actId, next);
      for (const { p, i } of plan) { if (i >= 0) acc.updated++; else acc.created++; acc.results.push({ index: p.index, id: p.id, actId, status: i >= 0 ? 'updated' : 'created' }); }
    }
    if (acc.errors.length && !partial) throw refuse(acc, 'UNKNOWN_REFERENCE');
    if (!acc.created && !acc.updated) return { noop: true };
    return { audit: { entity: 'act-section', entityId: 'bulk', action: 'import', before: null, after: { created: acc.created, updated: acc.updated, skipped: acc.skipped, failed: acc.errors.length } } };
  });
  audit('cms.act-section.bulk', admin.id, null, { created: acc.created, updated: acc.updated });
  return summary(acc, raw.length, done.version, partial ? 'partial' : 'atomic');
}

// ---------------------------------------------------------------- bulk document lists (battle opponents, weekly league)
// These two lists have no table of their own: they live in the content document next to the managed lists, so their concurrency token is the
// content version (`baseVersion` in the body). Existing entries are matched by name + city (case-insensitive).
const LISTS = {
  opponents: { fields: ['name', 'city', 'xp', 'won', 'lost'], required: ['name', 'xp'], append: 'front' },
  league: { fields: ['name', 'city', 'xp'], required: ['name', 'xp'], append: 'back', sortBy: 'xp' },
};
const listKey = (e) => `${String(e.name).trim().toLowerCase()}|${String(e.city || '').trim().toLowerCase()}`;
function listErrors(kind, item) {
  const cfg = LISTS[kind];
  const errs = [];
  if (!isObj(item)) return [{ field: '', message: 'item must be a JSON object' }];
  for (const k of Object.keys(item)) if (!cfg.fields.includes(k)) errs.push({ field: k, message: 'unknown field' });
  for (const k of cfg.required) if (item[k] === undefined) errs.push({ field: k, message: 'is required' });
  for (const k of ['name', 'city']) if (item[k] !== undefined && (typeof item[k] !== 'string' || item[k].length > 200)) errs.push({ field: k, message: 'must be a string of 200 characters at most' });
  if (typeof item.name === 'string' && !item.name.trim()) errs.push({ field: 'name', message: 'must not be empty' });
  for (const k of ['xp', 'won', 'lost']) if (item[k] !== undefined && (!Number.isInteger(item[k]) || item[k] < 0 || item[k] > 1000000000)) errs.push({ field: k, message: 'must be a whole number, 0 or more' });
  return errs;
}
async function bulkList(admin, kind, body, { partial = false, trust = false } = {}) {
  const cfg = LISTS[kind];
  const raw = itemsOf(body);
  if (body.baseVersion !== undefined && !Number.isInteger(body.baseVersion)) throw invalid([{ field: 'baseVersion', message: 'must be a whole number' }]);
  const acc = newAcc();
  const prepared = [];
  const seen = new Set();
  raw.forEach((item, index) => {
    const errs = listErrors(kind, item);
    if (!errs.length) { const k = listKey(item); if (seen.has(k)) errs.push({ field: 'name', message: `duplicate entry "${item.name}" in this request` }); seen.add(k); }
    if (errs.length) fail(acc, index, isObj(item) ? item.name : undefined, errs); else prepared.push({ index, item });
  });
  if (acc.errors.length && !partial) throw refuse(acc);
  const done = await inWrite(admin, async (tx) => {
    const st = await store.getState(tx);
    const current = Array.isArray((st.extra || {})[kind]) ? st.extra[kind] : [];
    const next = current.map((e) => ({ ...e }));
    const plan = [];
    for (const p of prepared) {
      const i = next.findIndex((e) => isObj(e) && listKey(e) === listKey(p.item));
      if (i >= 0 && canon({ ...next[i], ...p.item }) === canon(next[i])) skip(acc, p.index, p.item.name, 'duplicate: the same entry already exists');
      else plan.push({ p, i });
    }
    if (!plan.length) return { noop: true };
    if (!trust && plan.some((x) => x.i >= 0)) {
      // changing an existing entry needs the content version the caller saw; adding new entries does not
      const v = Number(st.version);
      const verr = body.baseVersion === undefined ? new AppError('Send baseVersion (the content version you last saw) to change existing entries.', 428, 'PRECONDITION_REQUIRED')
        : body.baseVersion !== v ? conflict('The content changed since you loaded it. Reload and try again.', 'VERSION_CONFLICT', { currentVersion: v }) : null;
      if (verr) {
        if (!partial) throw new AppError(`${verr.message}; nothing was saved`, verr.statusCode, verr.code, verr.details);
        for (const x of plan.filter((y) => y.i >= 0)) fail(acc, x.p.index, x.p.item.name, [{ field: 'baseVersion', message: verr.message }], verr.code);
      }
    }
    const adds = [];
    for (const x of plan) {
      if (acc.results.some((r) => r.index === x.p.index && r.status === 'failed')) continue;
      if (x.i >= 0) { next[x.i] = { ...next[x.i], ...x.p.item }; acc.updated++; acc.results.push({ index: x.p.index, id: x.p.item.name, status: 'updated' }); }
      else { adds.push(x.p.item); acc.created++; acc.results.push({ index: x.p.index, id: x.p.item.name, status: 'created' }); }
    }
    if (!acc.created && !acc.updated) return { noop: true };
    let merged = cfg.append === 'front' ? [...adds, ...next] : [...next, ...adds];
    if (cfg.sortBy) merged = merged.map((e, n) => ({ e, n })).sort((a, b) => (b.e[cfg.sortBy] || 0) - (a.e[cfg.sortBy] || 0) || a.n - b.n).map((x) => x.e);
    await tx.query("update public.cms_content_state set extra = jsonb_set(coalesce(extra, '{}'::jsonb), array[$1::text], $2::jsonb, true) where id = 1", [kind, JSON.stringify(merged)]);
    return { audit: { entity: kind, entityId: 'bulk', action: 'import', before: { count: current.length }, after: { count: merged.length, created: acc.created, updated: acc.updated } } };
  });
  audit(`cms.${kind}.bulk`, admin.id, null, { created: acc.created, updated: acc.updated });
  return summary(acc, raw.length, done.version, partial ? 'partial' : 'atomic');
}

// ---------------------------------------------------------------- act sections (children of an act)
async function actSections(actId) {
  const a = await get('acts', actId);
  return { act: a, sections: a.sections };
}
async function sectionWrite(admin, actId, fn, ifMatch) {
  const act = await get('acts', actId);
  const sections = fn(act.sections.map((s) => ({ ...s })));
  return replace(admin, 'acts', actId, { ...stripMeta(act), sections }, { ifMatch });
}
const stripMeta = (o) => { const c = { ...o }; for (const k of META_KEYS) delete c[k]; delete c.id; return c; };
const sectionError = (act, sid) => new AppError(`Section not found: ${sid}`, 404, 'NOT_FOUND', { act });
async function getSection(actId, sid) {
  const s = (await get('acts', actId)).sections.find((x) => x.id === sid);
  if (!s) throw sectionError(actId, sid);
  return s;
}
const addSection = (admin, actId, body, ifMatch) => sectionWrite(admin, actId, (list) => {
  if (!isObj(body) || typeof body.id !== 'string') throw invalid([{ field: 'id', message: 'is required' }]);
  if (list.some((s) => s.id === body.id)) throw conflict(`Section "${body.id}" already exists in this act`, 'ALREADY_EXISTS');
  return [...list, body];
}, ifMatch);
const putSection = (admin, actId, sid, body, ifMatch, patch) => sectionWrite(admin, actId, (list) => {
  const i = list.findIndex((s) => s.id === sid);
  if (i < 0) throw sectionError(actId, sid);
  if (!isObj(body)) throw invalid([{ field: '', message: 'body must be a JSON object' }]);
  if (body.id !== undefined && body.id !== sid) throw invalid([{ field: 'id', message: 'cannot be changed' }]);
  const next = patch ? { ...list[i], ...body } : { ...body, id: sid };
  if (patch) for (const k of Object.keys(body)) if (body[k] === null) delete next[k];
  list[i] = next;
  return list;
}, ifMatch);
const deleteSection = (admin, actId, sid, ifMatch) => sectionWrite(admin, actId, (list) => {
  if (!list.some((s) => s.id === sid)) throw sectionError(actId, sid);
  return list.filter((s) => s.id !== sid);
}, ifMatch);

// ---------------------------------------------------------------- featured judgment, audit log
async function getFeaturedJudgment() {
  const id = await store.getFeatured(db);
  return { judgmentId: id || null };
}
async function setFeaturedJudgment(admin, judgmentId) {
  const out = await inWrite(admin, async (tx) => {
    if (judgmentId !== null) {
      if (!(await tx.query('select 1 from public.cms_judgments where id = $1', [judgmentId])).rowCount) throw new AppError(`Unknown judgment "${judgmentId}"`, 400, 'UNKNOWN_REFERENCE', [{ field: 'judgmentId', message: 'no such judgment' }]);
    }
    const before = await store.getFeatured(tx);
    await store.setFeatured(tx, judgmentId);
    await tx.query("update public.cms_content_state set present_keys = case when 'featuredJudgmentId' = any(present_keys) then present_keys else array_append(present_keys, 'featuredJudgmentId') end where id = 1");
    return { audit: { entity: 'setting', entityId: 'featuredJudgmentId', action: 'setting', before: { judgmentId: before }, after: { judgmentId } } };
  });
  return { judgmentId, version: out.version };
}

async function listAudit({ limit, offset, entity, entityId }) {
  const params = [];
  const where = [];
  if (entity) { params.push(entity); where.push(`entity = $${params.length}`); }
  if (entityId) { params.push(entityId); where.push(`entity_id = $${params.length}`); }
  params.push(limit, offset);
  const rows = (await db.query(
    `select id, entity, entity_id, action, actor_id, actor_email, content_version, before, after, changed_at, count(*) over ()::int as total
       from public.cms_audit_log ${where.length ? `where ${where.join(' and ')}` : ''} order by changed_at desc, id desc limit $${params.length - 1} offset $${params.length}`, params)).rows;
  return {
    total: rows[0] ? rows[0].total : 0,
    items: rows.map((r) => ({ id: r.id, entity: r.entity, entityId: r.entity_id, action: r.action, actorId: r.actor_id, actorEmail: r.actor_email, version: r.content_version, before: r.before, after: r.after, at: r.changed_at })),
  };
}

module.exports = { RESOURCES, resourceOf, list, get, create, replace, remove, getUsage, bulk, bulkActSections, bulkList, MAX_BULK, actSections, getSection, addSection, putSection, deleteSection,
  getFeaturedJudgment, setFeaturedJudgment, listAudit, canon, shapeErrors };
