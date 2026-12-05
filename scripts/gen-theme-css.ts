/** Writes app/theme.css from the theme tokens: `npm run theme:css`. A test fails when the checked-in file is not what this writes. */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { buildThemeCss } from "../lib/theme/css";

writeFileSync(join(process.cwd(), "app", "theme.css"), buildThemeCss());
console.log("wrote app/theme.css");
