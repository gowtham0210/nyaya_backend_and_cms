// Individual CMS content APIs (admin only). Design: docs/CMS_CRUD_API_DESIGN.md, behaviour: docs/PHASE9_B2_CMS_NORMALIZATION_AND_CRUD.md.
// The whole-document APIs in cms.routes.js are unchanged and keep working on the same data.
const router = require('express').Router();
const { z } = require('zod');
const items = require('../services/cms-items.service');
const validate = require('../middleware/validate');
const asyncHandler = require('../utils/asyncHandler');
const AppError = require('../utils/AppError');
const { success } = require('../utils/response');
const multer = require('multer');
const { requireUser, requireRole } = require('../middleware/auth');
const excel = require('../services/bulk-excel.service');

const admin = [requireUser(), requireRole('admin')];

const listQuery = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
  q: z.string().trim().min(1).max(100).optional(),
  sort: z.enum(['position', 'id', 'updatedAt']).default('position'),
  order: z.enum(['asc', 'desc']).default('asc'),
  subjectId: z.string().trim().min(1).max(200).optional(),
  passageId: z.string().trim().min(1).max(200).optional(),
  section: z.string().trim().min(1).max(200).optional(),
  category: z.string().trim().min(1).max(200).optional(),
  kind: z.string().trim().min(1).max(200).optional(),
  court: z.string().trim().min(1).max(200).optional(),
  date: z.string().trim().min(1).max(200).optional(),
}).strict();
const idParams = z.object({ id: z.string().min(1).max(200) });
const sectionParams = z.object({ id: z.string().min(1).max(200), sectionId: z.string().min(1).max(200) });
const deleteQuery = z.object({ force: z.enum(['detach']).optional() }).strict();
const bulkQuery = z.object({ partial: z.enum(['true', 'false']).default('false') }).strict();
const auditQuery = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50), offset: z.coerce.number().int().min(0).default(0),
  entity: z.string().trim().min(1).max(60).optional(), entityId: z.string().trim().min(1).max(200).optional(),
}).strict();
const featuredBody = z.object({ judgmentId: z.string().trim().min(1).max(200).nullable() }).strict();

/** If-Match header: the rowVersion the client last saw (plain, quoted or weak). Absent = no check. */
function ifMatch(req) {
  const h = req.get('if-match');
  if (h === undefined) return undefined;
  const m = /^(?:W\/)?"?(\d{1,9})"?$/.exec(h.trim());
  if (!m) throw new AppError('If-Match must be the rowVersion of the item', 400, 'VALIDATION_ERROR', [{ field: 'If-Match', message: 'must be a number' }]);
  return Number(m[1]);
}
const etag = (res, item) => { if (item && item.rowVersion) res.set('ETag', `"${item.rowVersion}"`); };

for (const name of Object.keys(items.RESOURCES)) {
  const base = `/admin/cms/${name}`;
  const filterKeys = Object.keys(items.RESOURCES[name].filters);

  router.get(base, ...admin, validate({ query: listQuery }), asyncHandler(async (req, res) => {
    const { limit, offset, q, sort, order } = req.valid.query;
    const filters = Object.fromEntries(filterKeys.filter((k) => req.valid.query[k] !== undefined).map((k) => [k, req.valid.query[k]]));
    const out = await items.list(name, { limit, offset, q, sort, order, filters });
    res.set('Cache-Control', 'no-store');
    return success(res, out.items, 200, { total: out.total, limit, offset });
  }));
  router.post(`${base}/bulk`, ...admin, validate({ query: bulkQuery }), asyncHandler(async (req, res) =>
    success(res, await items.bulk(req.user, name, req.body, { partial: req.valid.query.partial === 'true' }))));
  router.post(base, ...admin, asyncHandler(async (req, res) => {
    const out = await items.create(req.user, name, req.body);
    etag(res, out);
    res.set('Location', `/api/v1${base}/${encodeURIComponent(out.id)}`);
    return success(res, out, 201);
  }));
  router.get(`${base}/:id`, ...admin, validate({ params: idParams }), asyncHandler(async (req, res) => {
    const out = await items.get(name, req.valid.params.id);
    res.set('Cache-Control', 'no-store');
    etag(res, out);
    return success(res, out);
  }));
  router.get(`${base}/:id/usage`, ...admin, validate({ params: idParams }), asyncHandler(async (req, res) => success(res, await items.getUsage(name, req.valid.params.id))));
  for (const [method, patch] of [['put', false], ['patch', true]]) {
    router[method](`${base}/:id`, ...admin, validate({ params: idParams }), asyncHandler(async (req, res) => {
      const out = await items.replace(req.user, name, req.valid.params.id, req.body, { patch, ifMatch: ifMatch(req) });
      etag(res, out);
      return success(res, out);
    }));
  }
  router.delete(`${base}/:id`, ...admin, validate({ params: idParams, query: deleteQuery }), asyncHandler(async (req, res) =>
    success(res, await items.remove(req.user, name, req.valid.params.id, { ifMatch: ifMatch(req), force: req.valid.query.force }))));
}

// Bulk import for the categories that are not a plain item resource: act sections (the CMS "laws" upload) and the two document-level lists.
const partialOf = (req) => req.valid.query.partial === 'true';
router.post('/admin/cms/act-sections/bulk', ...admin, validate({ query: bulkQuery }), asyncHandler(async (req, res) =>
  success(res, await items.bulkActSections(req.user, req.body, { partial: partialOf(req) }))));
for (const kind of ['opponents', 'league']) {
  router.post(`/admin/cms/${kind}/bulk`, ...admin, validate({ query: bulkQuery }), asyncHandler(async (req, res) =>
    success(res, await items.bulkList(req.user, kind, req.body, { partial: partialOf(req) }))));
}

// Excel upload: POST /admin/cms/<resource>/bulk-file (multipart, field "file", .xlsx) with the same templates as the CMS. Same result as the JSON bulk call.
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: excel.MAX_FILE_BYTES, files: 1, fields: 5 },
  fileFilter: (req, file, cb) => (/\.xlsx$/i.test(file.originalname || '') ? cb(null, true) : cb(new AppError('Only .xlsx files are accepted.', 400, 'INVALID_FILE'))),
}).single('file');
const receive = (req, res, next) => upload(req, res, (err) => {
  if (!err) return next();
  if (err instanceof AppError) return next(err);
  if (err.code === 'LIMIT_FILE_SIZE') return next(new AppError(`The file is too large (${excel.MAX_FILE_BYTES / 1024 / 1024} MB at most).`, 413, 'PAYLOAD_TOO_LARGE'));
  if (err.code === 'LIMIT_UNEXPECTED_FILE') return next(new AppError('The file must be sent in a form-data field named exactly "file" (type File), one file only.', 400, 'VALIDATION_ERROR', [{ field: err.field || 'file', message: 'unexpected field' }]));
  if (/boundary|Multipart/i.test(String(err.message))) return next(new AppError('The request is not a valid multipart upload. In Postman use Body > form-data and do not set the Content-Type header yourself.', 400, 'VALIDATION_ERROR'));
  return next(new AppError('The upload could not be read. Send multipart/form-data with one .xlsx file in the field "file".', 400, 'VALIDATION_ERROR'));
});
for (const resource of Object.keys(excel.KINDS)) {
  router.post(`/admin/cms/${resource}/bulk-file`, ...admin, validate({ query: bulkQuery }), receive, asyncHandler(async (req, res) =>
    success(res, await excel.importFile(req.user, resource, req.file, { partial: partialOf(req) }))));
}

// Sections of an act (the act's rowVersion is the concurrency token: a section edit is an edit of the act).
const SEC = '/admin/cms/acts/:id/sections';
router.get(SEC, ...admin, validate({ params: idParams }), asyncHandler(async (req, res) => {
  const { sections } = await items.actSections(req.valid.params.id);
  return success(res, sections, 200, { total: sections.length });
}));
router.post(SEC, ...admin, validate({ params: idParams }), asyncHandler(async (req, res) =>
  success(res, (await items.addSection(req.user, req.valid.params.id, req.body, ifMatch(req))), 201)));
router.get(`${SEC}/:sectionId`, ...admin, validate({ params: sectionParams }), asyncHandler(async (req, res) =>
  success(res, await items.getSection(req.valid.params.id, req.valid.params.sectionId))));
router.put(`${SEC}/:sectionId`, ...admin, validate({ params: sectionParams }), asyncHandler(async (req, res) =>
  success(res, await items.putSection(req.user, req.valid.params.id, req.valid.params.sectionId, req.body, ifMatch(req), false))));
router.patch(`${SEC}/:sectionId`, ...admin, validate({ params: sectionParams }), asyncHandler(async (req, res) =>
  success(res, await items.putSection(req.user, req.valid.params.id, req.valid.params.sectionId, req.body, ifMatch(req), true))));
router.delete(`${SEC}/:sectionId`, ...admin, validate({ params: sectionParams }), asyncHandler(async (req, res) =>
  success(res, await items.deleteSection(req.user, req.valid.params.id, req.valid.params.sectionId, ifMatch(req)))));

// Featured judgment (a document-level setting) and the audit trail.
router.get('/admin/cms/settings/featured-judgment', ...admin, asyncHandler(async (req, res) => success(res, await items.getFeaturedJudgment())));
router.put('/admin/cms/settings/featured-judgment', ...admin, validate({ body: featuredBody }), asyncHandler(async (req, res) =>
  success(res, await items.setFeaturedJudgment(req.user, req.valid.body.judgmentId))));
router.get('/admin/cms/audit', ...admin, validate({ query: auditQuery }), asyncHandler(async (req, res) => {
  const q = req.valid.query;
  const out = await items.listAudit(q);
  res.set('Cache-Control', 'no-store');
  return success(res, out.items, 200, { total: out.total, limit: q.limit, offset: q.offset });
}));

module.exports = router;
