const { json, methodNotAllowed } = require('../lib/server');
module.exports = async (req, res) => {
  if (req.method !== 'GET') return methodNotAllowed(res, ['GET']);
  return json(res, 200, { ok: true, app: 'KaziMatch', time: new Date().toISOString() });
};
