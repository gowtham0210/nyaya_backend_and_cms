// Optimistic concurrency helpers shared by the item APIs: the caller says which rowVersion it last saw.
const AppError = require('./AppError');

/** If-Match header: the rowVersion the client last saw (plain, quoted or weak). Absent = undefined. */
function ifMatch(req) {
  const h = req.get('if-match');
  if (h === undefined) return undefined;
  const m = /^(?:W\/)?"?(\d{1,9})"?$/.exec(h.trim());
  if (!m) throw new AppError('If-Match must be the rowVersion of the item', 400, 'VALIDATION_ERROR', [{ field: 'If-Match', message: 'must be a number' }]);
  return Number(m[1]);
}
const etag = (res, item) => { if (item && item.rowVersion) res.set('ETag', `"${item.rowVersion}"`); };

module.exports = { ifMatch, etag };
