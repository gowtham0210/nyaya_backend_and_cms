const users = require('../repositories/users.repository');
const { contentRepository } = require('../repositories');
const AppError = require('../utils/AppError');

const get = (userId) => users.getSettings(userId);

async function update(userId, patch) {
  if (patch.goalId) {
    const { goals } = await contentRepository.getSnapshot();
    if (!goals.some((g) => g.id === patch.goalId)) throw new AppError('Unknown goal', 400, 'VALIDATION_ERROR', [{ field: 'goalId', message: 'Unknown goal id' }]);
  }
  return users.updateSettings(userId, patch);
}

module.exports = { get, update };
