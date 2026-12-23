const config = require('../../config/env');

let instance = null;
/** The configured provider ('stub' or 'bedrock'). Tests can inject their own with setProvider(). */
function getProvider() {
  if (instance) return instance;
  if (config.chat.provider === 'bedrock') instance = require('./bedrock').createBedrockProvider();
  else instance = require('./stub').createStubProvider();
  return instance;
}
const setProvider = (p) => { instance = p; };

module.exports = { getProvider, setProvider };
