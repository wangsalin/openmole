const fs = require('node:fs/promises');
const path = require('node:path');

module.exports = async function globalTeardown() {
  await fs.rm(path.join(__dirname, '../../.auth/admin.json'), {
    force: true,
  });
};
