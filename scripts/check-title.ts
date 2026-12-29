/**
 * Checks the title of a commit or a pull request: “type(scope): description”.
 * release-please reads these titles to choose the next version and to write the release notes.
 */
const TYPES = [
  "feat",
  "fix",
  "perf",
  "refactor",
  "docs",
  "test",
  "build",
  "ci",
  "chore",
  "style",
  "revert",
];
const title = process.argv[2] ?? "";
const pattern = new RegExp(
  `^(${TYPES.join("|")})(\\([a-z0-9-]+\\))?!?: ([A-Z]+-\\d+ )?[a-z]\\S*( \\S+)*$`,
);
// Git writes these itself. They never reach main, because a pull request is squashed.
const byGit = /^(Merge|Revert|fixup!|squash!|amend!) /;

if (!pattern.test(title) && !byGit.test(title)) {
  console.error(
    `“${title}” is not a valid title.\nWrite “type: description” with a small letter first, such as “feat: add a dark theme”.\nTypes: ${TYPES.join(", ")}.`,
  );
  process.exit(1);
}
