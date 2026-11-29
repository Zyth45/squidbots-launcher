// Folder rules shared by main.cjs and the tests.
const path = require('node:path');
const { updateAllowed } = require('./repack-update.cjs');

// A game or server folder may not be the launcher folder, sit inside it, or hold it.
function launcherClash(folder, launcherRoot) {
  const target = path.resolve(folder).toLowerCase();
  const root = path.resolve(launcherRoot).toLowerCase();
  return target === root || target.startsWith(root + path.sep) || root.startsWith(target + path.sep);
}

// A test launcher (COA_UPDATE_ONLY_UNDER set) installs, takes or moves a server only under that folder. Unset: no limit.
// Strictly under it, like its updates (the root itself is not a server folder); or exactly COA_SERVER_ONLY.
const serverAllowed = (folder, only = process.env.COA_UPDATE_ONLY_UNDER, exact = process.env.COA_SERVER_ONLY) => updateAllowed(folder, only, exact);

module.exports = { launcherClash, serverAllowed };
