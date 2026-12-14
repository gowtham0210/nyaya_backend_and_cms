// TEMPORARY. Serves bundled seed JSON generated from the Flutter app's mock data
// (scripts/dump-flutter-seed.dart). Static, read-only public content only.
// Never use this pattern for user data (progress, auth, bookmarks): those need PostgreSQL.
const builtin = require('../data/seed/builtin.json');
const cms = require('../data/seed/cms-content.json');
const { buildSnapshot } = require('./content.snapshot');

const snapshot = buildSnapshot(builtin, cms);

module.exports = {
  name: 'mock',
  async getSnapshot() {
    return snapshot;
  },
};
