// The CommonJS build sits beside the ES module build; this marker makes Node
// read the .js files under dist/cjs as CommonJS.
import { writeFileSync } from "node:fs";
writeFileSync(new URL("../dist/cjs/package.json", import.meta.url), '{\n  "type": "commonjs"\n}\n');
