// Upstream plist 5 is ESM-only and has no default export. Electron's build tools use both
// `import plist from "plist"` and `require("plist").parse`, so expose one API in both forms.
import { build, buildBinary, parse, parseBinary, parseOpenStep } from "@orc/plist";

const plist = { build, buildBinary, parse, parseBinary, parseOpenStep };
export { build, buildBinary, parse, parseBinary, parseOpenStep };
export default plist;
