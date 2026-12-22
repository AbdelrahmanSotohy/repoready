import { addExifToJpeg } from "./exif.ts";
import { SAMPLE_PHOTO_BASE64 } from "./sample-photo.ts";
import type { GitState, ProjectSource, SkippedEntry, SourceFile } from "../core/types.ts";

/**
 * A made-up student project with planted problems. Every credential, name, address and number is
 * fake. Values with a credential shape are joined from pieces so that this source file does not
 * contain them and secret scanners do not raise false alarms about this repository.
 */
const j = (...parts: string[]): string => parts.join("");

const FAKE = {
  awsKey: j("AKIA", "FAKE0DEMO1", "KEY234"),
  githubToken: j("ghp", "_", "FakeDemoToken0", "NotReal1NotReal2", "Zq8Xw3"),
  wifiPassword: j("tomato", "-plant-", "42"),
  envSecret: j("fake", "Session", "Key-", "9Qz7"),
  dbPassword: j("basil", "Leaf", "77"),
  windowsPath: j("C:", "\\Users\\", "someone", "\\Documents\\plant-monitor\\data.csv"),
  phone: j("+971", " 50 ", "123", " 4567"),
  email: j("student.name", "@", "plantmail.dev"),
  supervisor: j("lab.contact", "@", "plantmail.dev"),
};

interface DemoFile {
  path: string;
  content: string | Uint8Array;
  git: GitState;
  staged?: boolean;
}

export function samplePhoto(): Uint8Array {
  const binary = atob(SAMPLE_PHOTO_BASE64);
  const jpeg = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  return addExifToJpeg(jpeg, { make: "DemoCam", model: "Synthetic 1", dateTime: "2026:01:01 12:00:00", gps: true });
}

export function demoFiles(): DemoFile[] {
  return [
    {
      path: "README.md",
      git: "tracked",
      content: `# Smart Plant Monitor

A soil-moisture monitor for houseplants that logs readings from an ESP32 and shows them in a small web page.

![Dashboard](docs/dashboard.png)

## Hardware

- ESP32 board
- Capacitive soil sensor

See the [wiring guide](docs/wiring.md) and the [parts list](docs/parts.md).
`,
    },
    { path: "docs/parts.md", git: "tracked", content: "# Parts\n\n| Part | Quantity |\n| --- | --- |\n| ESP32 | 1 |\n| Soil sensor | 2 |\n" },
    { path: "docs/credits.md", git: "tracked", content: `# Credits\n\nLab bench provided by the course. Contact: ${FAKE.supervisor}\n` },
    {
      path: "firmware/src/main.cpp",
      git: "tracked",
      content: `#include <WiFi.h>

void setup() {
  Serial.begin(115200);
  WiFi.begin("PlantLab", "${FAKE.wifiPassword}");
}

void loop() {
  int moisture = analogRead(34);
  Serial.println(moisture);
  delay(60000);
}
`,
    },
    { path: "firmware/platformio.ini", git: "tracked", content: "[env:esp32dev]\nplatform = espressif32\nboard = esp32dev\nframework = arduino\nlib_deps =\n  bblanchon/ArduinoJson@^7.0.0\n  knolleary/PubSubClient\n" },
    {
      path: "server/app.py",
      git: "tracked",
      content: `import csv
from flask import Flask, jsonify

app = Flask(__name__)
AWS_ACCESS_KEY_ID = "${FAKE.awsKey}"
DATA_FILE = r"${FAKE.windowsPath}"


@app.get("/readings")
def readings():
    with open(DATA_FILE) as handle:
        return jsonify(list(csv.DictReader(handle)))
`,
    },
    { path: "server/requirements.txt", git: "tracked", content: "flask==3.1.0\nboto3>=1.35\npandas\n" },
    { path: "server/.env", git: "tracked", content: `SESSION_SECRET=${FAKE.envSecret}\nDATABASE_URL=postgres://plants:${FAKE.dbPassword}@db.plantmail.dev:5432/plants\n` },
    { path: "scripts/upload.sh", git: "untracked", content: `#!/bin/sh\n# Temporary, remove later\nexport GITHUB_TOKEN=${FAKE.githubToken}\ncurl -H "Authorization: Bearer $GITHUB_TOKEN" "$UPLOAD_URL"\n` },
    { path: "web/package.json", git: "tracked", content: `{\n  "name": "plant-monitor-web",\n  "dependencies": {\n    "react": "^19.0.0",\n    "vite": "^8.0.0"\n  }\n}\n` },
    { path: "web/src/main.js", git: "tracked", content: "const rows = await fetch('/readings').then((response) => response.json());\ndocument.body.textContent = `${rows.length} readings`;\n" },
    { path: "report/notes.txt", git: "tracked", staged: true, content: `Presentation on Tuesday.\nCall me on ${FAKE.phone} or write to ${FAKE.email}\n` },
    { path: "photos/setup.jpg", git: "tracked", content: samplePhoto() },
    { path: "server/run.log", git: "tracked", content: "2026-01-01 12:00:00 server started\n2026-01-01 12:00:05 12 readings loaded\n" },
    { path: ".DS_Store", git: "tracked", content: Uint8Array.of(0, 0, 0, 1, 0x42, 0x75, 0x64, 0x31, 0, 0) },
    { path: ".gitignore", git: "tracked", content: "node_modules/\n*.tmp\n" },
    { path: "server/cache.tmp", git: "ignored", content: "scratch\n" },
    {
      path: "repoready.config.json",
      git: "tracked",
      content: `${JSON.stringify({ suppressions: [{ rule: "privacy/email-address", path: "docs/credits.md", reason: "Public lab address, agreed with the course staff." }] }, null, 2)}\n`,
    },
  ];
}

const SKIPPED: SkippedEntry[] = [
  { path: "web/node_modules", reason: "dependency-folder", isDirectory: true, git: "ignored" },
  { path: "server/__pycache__", reason: "cache-folder", isDirectory: true, git: "tracked" },
];

/** The synthetic project in the shape the engine expects. */
export function demoSource(): ProjectSource {
  const files: SourceFile[] = demoFiles().map(({ path, content, git, staged }) => {
    const bytes = typeof content === "string" ? new TextEncoder().encode(content) : content;
    return { path, size: bytes.length, git, staged: staged ?? false, load: (head) => Promise.resolve(head === undefined ? bytes : bytes.subarray(0, head)) };
  });
  return {
    name: "smart-plant-monitor",
    kind: "demo",
    files,
    skipped: SKIPPED.map((entry) => ({ ...entry })),
    git: { mode: "repository", gitAvailable: true, note: "Simulated git data for a made-up project. The real tool asks git and does not scan the full history." },
  };
}
