// Administrative actions leave one structured line in the server log: who (account id), what, which target (id).
// Never the e-mail, name, token or any content. A durable, queryable audit table would need a migration (not applied);
// content publishes are already recorded permanently in cms_content_history.
const audit = (action, adminId, target, extra = {}) =>
  console.info(JSON.stringify({ audit: action, by: adminId, target: target || null, at: new Date().toISOString(), ...extra }));
module.exports = { audit };
