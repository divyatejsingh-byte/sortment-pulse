// Fails when code changed but docs/CONTEXT.md did not, so the project memory cannot silently go stale.
// Usage: npm run docs:check            (compares the working tree + commits against origin/main)
// Opt out for a change that needs no doc update: put [skip-docs] in a commit message.
const { execSync } = require("child_process");

const run = (cmd) => execSync(cmd, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();

function baseRef() {
  for (const ref of ["origin/main", "main"]) {
    try { run(`git rev-parse --verify ${ref}`); return ref; } catch { /* try next */ }
  }
  return null;
}

const base = baseRef();
if (!base) { console.log("docs:check skipped (no main branch found to compare against)."); process.exit(0); }

let mergeBase;
try { mergeBase = run(`git merge-base ${base} HEAD`); } catch { console.log("docs:check skipped (no common history with main)."); process.exit(0); }

const files = new Set();
for (const cmd of [`git diff --name-only ${mergeBase}`, "git ls-files --others --exclude-standard"]) {
  try { run(cmd).split(/\r?\n/).filter(Boolean).forEach((f) => files.add(f.replace(/\\/g, "/"))); } catch { /* ignore */ }
}

// Only code that changes behaviour needs a doc note.
const isCode = (f) => /^(app|lib|config|prisma|scripts)\//.test(f) || /^(middleware\.ts|next\.config\.mjs|vercel\.json|package\.json|instrumentation\.ts)$/.test(f);
const code = [...files].filter(isCode);
if (code.length === 0) { console.log("docs:check ok (no code changes)."); process.exit(0); }

let log = "";
try { log = run(`git log ${mergeBase}..HEAD --format=%B`); } catch { /* ignore */ }
if (/\[skip-docs\]/i.test(log)) { console.log("docs:check skipped ([skip-docs] in a commit message)."); process.exit(0); }

if (files.has("docs/CONTEXT.md")) { console.log(`docs:check ok (${code.length} code file(s) changed, docs/CONTEXT.md updated).`); process.exit(0); }

console.error(
  `docs:check FAILED: ${code.length} code file(s) changed but docs/CONTEXT.md was not updated.\n` +
  "Add a line to the Change log in docs/CONTEXT.md (and fix any section the change made untrue).\n" +
  "If the change really needs no doc update, add [skip-docs] to a commit message.\n" +
  "Changed: " + code.slice(0, 8).join(", ") + (code.length > 8 ? ", ..." : "")
);
process.exit(1);
