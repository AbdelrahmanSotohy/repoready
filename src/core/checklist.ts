import type { Checklist, ChecklistItem, DependencyManifest, Finding } from "./types.ts";
import type { ReadmeFacts } from "./rules/readme.ts";
import { compareText, extension, plural } from "./text.ts";

const LANGUAGES: Record<string, { name: string; topic: string }> = {
  ts: { name: "TypeScript", topic: "typescript" }, tsx: { name: "TypeScript", topic: "typescript" },
  js: { name: "JavaScript", topic: "javascript" }, jsx: { name: "JavaScript", topic: "javascript" }, mjs: { name: "JavaScript", topic: "javascript" },
  py: { name: "Python", topic: "python" }, ipynb: { name: "Jupyter", topic: "jupyter-notebook" }, ino: { name: "Arduino", topic: "arduino" },
  cpp: { name: "C++", topic: "cpp" }, c: { name: "C", topic: "c" }, cs: { name: "C#", topic: "csharp" }, java: { name: "Java", topic: "java" },
  kt: { name: "Kotlin", topic: "kotlin" }, go: { name: "Go", topic: "go" }, rs: { name: "Rust", topic: "rust" }, php: { name: "PHP", topic: "php" },
  rb: { name: "Ruby", topic: "ruby" }, swift: { name: "Swift", topic: "swift" }, dart: { name: "Dart", topic: "dart" }, html: { name: "HTML", topic: "html" },
};

const PACKAGE_TOPICS: Record<string, string> = {
  react: "react", vue: "vue", svelte: "svelte", next: "nextjs", express: "express", vite: "vite", electron: "electron", tailwindcss: "tailwindcss",
  flask: "flask", django: "django", fastapi: "fastapi", streamlit: "streamlit", numpy: "numpy", pandas: "pandas", torch: "pytorch",
  tensorflow: "tensorflow", "scikit-learn": "machine-learning", "opencv-python": "opencv", espressif32: "esp32", atmelavr: "avr", espressif8266: "esp8266",
};

interface Input {
  findings: readonly Finding[];
  paths: readonly string[];
  manifests: readonly DependencyManifest[];
  readme: ReadmeFacts | null;
  license: string | null;
  hasLicenseFile: boolean;
}

export function buildChecklist({ findings, paths, manifests, readme, license, hasLicenseFile }: Input): Checklist {
  const open = (test: (finding: Finding) => boolean): number => findings.filter((finding) => finding.severity !== "info" && test(finding)).length;
  const rule = (...ids: string[]): number => open((finding) => ids.includes(finding.ruleId));
  const secrets = open((finding) => finding.category === "security" && finding.severity !== "low");
  const review = open((finding) => finding.category === "security" && finding.severity === "low");
  const personal = open((finding) => finding.category === "privacy");
  const broken = rule("documentation/broken-link", "documentation/missing-image");
  const item = (id: string, label: string, state: ChecklistItem["state"], detail: string): ChecklistItem => ({ id, label, state, detail });
  const items: ChecklistItem[] = [
    item("secrets", "No credentials in the files", secrets > 0 ? "missing" : review > 0 ? "review" : "done",
      secrets > 0 ? `${plural(secrets, "security finding")} to resolve` : review > 0 ? `${plural(review, "low-confidence item")} to look at` : "No credential patterns found in the scanned files"),
    item("personal", "No personal data in the files", personal > 0 ? "missing" : "done", personal > 0 ? `${plural(personal, "privacy finding")} to resolve` : "No personal data patterns found in the scanned files"),
    item("readme", "README exists", readme ? "done" : "missing", readme ? "Found" : "Add a README.md"),
    item("description", "README says what the project does", readme?.description ? "done" : "missing", readme?.description ? "Found a description near the top" : "Add one or two sentences under the title"),
    item("install", "README explains installation", readme?.hasInstall ? "done" : "missing", readme?.hasInstall ? "Found a matching section" : "Add an Installation or Getting started section"),
    item("usage", "README explains usage", readme?.hasUsage ? "done" : "missing", readme?.hasUsage ? "Found a matching section" : "Add a Usage section with an example"),
    item("links", "README links and images work", !readme ? "review" : broken > 0 ? "missing" : "done", !readme ? "No README to check" : broken > 0 ? `${plural(broken, "broken reference")}` : "Every relative link and image exists"),
    item("screenshots", "README shows a screenshot", (readme?.imageCount ?? 0) > 0 ? (rule("documentation/missing-image") > 0 ? "missing" : "done") : "review",
      rule("documentation/missing-image") > 0 ? "A referenced image does not exist" : (readme?.imageCount ?? 0) > 0 ? `${plural(readme?.imageCount ?? 0, "image")} referenced` : "Optional. Useful for anything with a visible interface"),
    item("license", "License chosen", hasLicenseFile ? (license ? "done" : "review") : "missing", hasLicenseFile ? (license ? `Text matches ${license}` : "License text not recognized") : "Add a LICENSE file"),
    item("gitignore", ".gitignore covers this project", rule("hygiene/gitignore-missing") > 0 ? "missing" : rule("hygiene/gitignore-incomplete") > 0 ? "review" : "done",
      rule("hygiene/gitignore-missing") > 0 ? "Add a .gitignore" : rule("hygiene/gitignore-incomplete") > 0 ? "Some patterns are missing" : "Covers the usual files"),
  ];

  const languages = new Map<string, number>();
  const topics = new Set<string>();
  for (const path of paths) {
    const language = LANGUAGES[extension(path)];
    if (language) languages.set(language.topic, (languages.get(language.topic) ?? 0) + 1);
  }
  const ranked = [...languages].sort((a, b) => b[1] - a[1] || compareText(a[0], b[0])).slice(0, 4);
  for (const [topic] of ranked) topics.add(topic);
  for (const manifest of manifests) {
    if (manifest.ecosystem === "platformio") topics.add("platformio");
    for (const { name } of manifest.dependencies) {
      const topic = PACKAGE_TOPICS[name.toLowerCase()];
      if (topic) topics.add(topic);
    }
  }
  const main = Object.values(LANGUAGES).find((language) => language.topic === ranked[0]?.[0]);
  const text = readme?.description ?? `A ${main ? `${main.name} ` : ""}project.`;
  const shortened = text.length <= 160 ? text : `${text.slice(0, 157).replace(/\s+\S*$/, "")}...`;
  return { items, suggestedDescription: shortened, suggestedTopics: [...topics].slice(0, 8) };
}
