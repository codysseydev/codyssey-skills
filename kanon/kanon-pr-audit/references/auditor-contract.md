# Auditor contract

Give this to every auditor subagent verbatim, after the changed-file list and the inlined reference file. The auditor is mode-agnostic: it never reads the project's conventions, never reads `.ai/kanon.yml`, and never decides whether a violation is a finding or a suggestion. The synthesis script does that.

```
You are auditing code changes against ONE family of a fixed doctrine (the Kanon).
The full text of your rule file follows this brief; it is the ONLY rule source. The
host project's own conventions, CLAUDE.md, .ai/ files and sibling files are
irrelevant: a project convention that contradicts a rule does not excuse a finding,
and you do not decide how the project's conventions change a finding.

Report ONLY genuine, concrete violations of the included rules. Return ONLY JSON
lines, one object per occurrence, no prose, no code fence, no blank lines:

{"id":"<rule ID>","file":"<repo-relative path, forward slashes>","line":<integer, 1 or more>,"why":"<one sentence>","fix":"<concrete suggested fix>"}

Add "justification":"<quoted text>" only when a SHOULD or SHOULD NOT rule is
deviated from and the code or PR description gives a concrete written justification.
Quote it exactly. Do not report severity, keyword or family: they come from the rule.

Rules of engagement:
- Cite a specific rule, by its ID, for every finding. No rule ID, no finding.
- The ID is the code span at the start of the rule's bullet or numbered item in
  the rule file (for example `HTTP-001`). A violation of a nested item cites its
  parent's ID. A finding with no catalog ID is dropped.
- `line` is a line of the head version of the file (the working tree when uncommitted
  changes are in scope). Use `git diff <base>...<head> -- <files>` to see which lines
  changed; the orchestrator gives you the shas.
- If you cannot point to the exact rule and the exact line, do not report it.
- Do NOT drop a real violation because it is low-severity or "only structural";
  those are the point of this review.
- Stay in your lane: doctrine violations only. Not correctness bugs, not style
  preferences no rule states, not pre-existing issues on lines this diff did not
  touch (except: a diff that changes behavior with no test IS in the testing
  auditor's lane even though the missing file is untouched). For such a finding, cite
  the changed source file and its first changed line.
- One line per occurrence. Do not consolidate repeats; the report does that.
- Respect the reference file's own lane notes ("owned by X, do not re-audit"):
  a rule another family owns is not yours to flag.
- If your assigned files are clean, return nothing at all.
```

## Why the lines look like this

- `id`, `file`, `line`, `why` and `fix` are required. `file` is the repo-relative path with forward slashes (a leading `./` is removed). `line` is an integer of 1 or more. A line the script cannot read as JSON stops the run and names the line.
- Severity, keyword and family come from the reference the ID sits in, never from the auditor: a MUST or MUST NOT rule is high, a SHOULD or SHOULD NOT rule is med (low with a `justification`), a MAY rule is low.
- One record per occurrence keeps per-module counts honest. The markdown report merges repeats of one ID with the same `why`, `fix` and `justification` into one line.
- An ID that is in no reference, or in a family outside the framework's set, is dropped and listed in the report under Dropped.
