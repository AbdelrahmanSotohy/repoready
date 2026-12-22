import { basename, dirname } from "../text.ts";

const FILE = /^(?:licen[sc]e|copying|unlicense)(?:[-_.].*)?$/i;

export function isLicenseFile(path: string): boolean {
  return dirname(path) === "" && FILE.test(basename(path));
}

/** Names a license from its text. This is text matching, not a legal assessment. */
export function detectLicense(text: string): string | null {
  const t = text.replace(/\s+/g, " ").toLowerCase();
  const version = /version (\d)(?:\.(\d))?/.exec(t);
  if (t.includes("gnu affero general public license")) return "AGPL-3.0";
  if (t.includes("gnu lesser general public license")) return version?.[1] === "2" ? "LGPL-2.1" : "LGPL-3.0";
  if (t.includes("gnu general public license")) return version?.[1] === "2" ? "GPL-2.0" : "GPL-3.0";
  if (t.includes("apache license") && t.includes("version 2.0")) return "Apache-2.0";
  if (t.includes("mozilla public license") && t.includes("2.0")) return "MPL-2.0";
  if (t.includes("permission is hereby granted, free of charge") && t.includes("the above copyright notice")) return "MIT";
  if (t.includes("redistribution and use in source and binary forms")) return t.includes("neither the name") ? "BSD-3-Clause" : "BSD-2-Clause";
  if (t.includes("permission to use, copy, modify, and/or distribute this software for any purpose")) return "ISC";
  if (t.includes("this is free and unencumbered software released into the public domain")) return "Unlicense";
  if (t.includes("cc0 1.0 universal")) return "CC0-1.0";
  if (t.includes("creative commons attribution-sharealike 4.0")) return "CC-BY-SA-4.0";
  if (t.includes("creative commons attribution 4.0")) return "CC-BY-4.0";
  if (t.includes("boost software license")) return "BSL-1.0";
  return null;
}
