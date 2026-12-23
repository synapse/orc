// Node 24 can require the ESM-only upstream. Keep CommonJS callers on the same API as ESM.
const upstream = require("@orc/plist");
const plist = {
  build: upstream.build,
  buildBinary: upstream.buildBinary,
  parse: upstream.parse,
  parseBinary: upstream.parseBinary,
  parseOpenStep: upstream.parseOpenStep,
};
module.exports = plist;
module.exports.default = plist;
