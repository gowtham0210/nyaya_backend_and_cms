// Ask Senior (learner chat, signed-in accounts) and its admin settings. Mounted at the API root.
// POST /chat/messages answers as JSON, or as a server-sent-event stream when the app sends "Accept: text/event-stream":
//   event: progress  { type: 'plan'|'tool', ... }   while Senior looks things up
//   event: answer    { conversationId, message, remaining }   the checked answer (never shown before the checker has passed it)
//   event: error     { code, message }              instead of answer
// Answers are not streamed word by word on purpose: nothing is shown before the answer checker has read it.
const router = require('express').Router();
const svc = require('../services/chat.service');
const v = require('../validators/chat.validator');
const validate = require('../middleware/validate');
const asyncHandler = require('../utils/asyncHandler');
const { success } = require('../utils/response');
const { requireUser, requireRole } = require('../middleware/auth');

const auth = [requireUser()]; // named "auth" so the OpenAPI route test recognises protected routes
const admin = [requireUser(), requireRole('admin')];
const noStore = (res) => res.set('Cache-Control', 'no-store');
const wantsStream = (req) => /text\/event-stream/i.test(req.get('accept') || '');

router.get('/chat/status', ...auth, asyncHandler(async (req, res) => { noStore(res); return success(res, await svc.usageFor(req.user)); }));

router.post('/chat/messages', ...auth, validate({ body: v.askBody }), asyncHandler(async (req, res) => {
  noStore(res);
  const ac = new AbortController();
  res.on('close', () => { if (!res.writableEnded) ac.abort(); }); // the learner left: stop paying for the answer
  if (!wantsStream(req)) return success(res, await svc.ask(req.user, req.valid.body, { signal: ac.signal }));
  let started = false;
  const send = (event, data) => { if (!started) { res.status(200).set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' }); res.flushHeaders(); started = true; } res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); };
  try {
    const out = await svc.ask(req.user, req.valid.body, { signal: ac.signal, onEvent: (e) => send('progress', e) });
    send('answer', out);
  } catch (e) {
    if (!started) throw e; // nothing sent yet: the normal JSON error (limits, disabled, not found)
    send('error', { code: e.code || 'CHAT_FAILED', message: e.isOperational ? e.message : 'Something went wrong. Please try again.' });
  }
  return res.end();
}));

router.get('/chat/conversations', ...auth, validate({ query: v.listQuery }), asyncHandler(async (req, res) => {
  noStore(res);
  const out = await svc.listConversations(req.user, req.valid.query);
  return success(res, out.items, 200, { total: out.total, ...req.valid.query });
}));
router.delete('/chat/conversations', ...auth, asyncHandler(async (req, res) => success(res, await svc.deleteAllConversations(req.user))));
router.get('/chat/conversations/:id', ...auth, validate({ params: v.idParam }), asyncHandler(async (req, res) => { noStore(res); return success(res, await svc.getConversation(req.user, req.valid.params.id)); }));
router.delete('/chat/conversations/:id', ...auth, validate({ params: v.idParam }), asyncHandler(async (req, res) => success(res, await svc.deleteConversation(req.user, req.valid.params.id))));
router.post('/chat/messages/:id/report', ...auth, validate({ params: v.idParam, body: v.reportBody }), asyncHandler(async (req, res) => success(res, await svc.report(req.user, req.valid.params.id, req.valid.body), 201)));

router.get('/admin/chat/service', ...admin, asyncHandler(async (req, res) => { noStore(res); return success(res, await svc.adminService()); }));
router.put('/admin/chat/service', ...admin, validate({ body: v.serviceBody }), asyncHandler(async (req, res) => success(res, await svc.adminUpdateService(req.user, req.valid.body))));
router.get('/admin/chat/reports', ...admin, validate({ query: v.reportsQuery }), asyncHandler(async (req, res) => {
  noStore(res);
  const out = await svc.adminReports(req.valid.query);
  return success(res, out.items, 200, { total: out.total, limit: req.valid.query.limit, offset: req.valid.query.offset });
}));
router.post('/admin/chat/reports/:id/resolve', ...admin, validate({ params: v.idParam, body: v.resolveBody }), asyncHandler(async (req, res) => success(res, await svc.adminResolve(req.user, req.valid.params.id, req.valid.body))));

module.exports = router;
