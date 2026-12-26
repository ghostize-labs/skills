/** Static documents served as MCP resources. */

export const RESULT_CONTRACT = `# ghostize.result/v1

\`ghostize <command> --json\` prints one JSON object on stdout for every outcome, including errors.

| Field | Type | Meaning |
| --- | --- | --- |
| \`schema\` | string | Always \`ghostize.result/v1\` |
| \`tool\` | string | Command name, such as \`fact-lock\` |
| \`version\` | string | CLI version |
| \`ok\` | boolean | True only when \`exitCode\` is 0 |
| \`exitCode\` | integer | Same as the process exit code |
| \`summary\` | string | One line for people |
| \`findings\` | array | \`code\`, \`severity\`, \`message\`, plus details such as \`line\`, \`before\` and \`after\` |
| \`result\` | object or null | Same data as the matching MCP tool's \`structuredContent\` |
| \`error\` | object or null | \`code\`, \`message\` and \`hint\` when \`exitCode\` is 2 or 3 |

## Exit codes

| Code | Meaning | Next step |
| --- | --- | --- |
| 0 | Completed; nothing to fix | Continue |
| 1 | Completed; findings present | Read \`findings\`, fix, rerun |
| 2 | Usage or input error | Correct the command; do not retry it unchanged |
| 3 | Internal error or unavailable dependency | Report it; do not count it as a pass |

## Finding codes

\`FACT_DROPPED\`, \`FACT_ALTERED\`, \`FACT_ADDED\`, \`CHAR_HIDDEN\`, \`CITE_MISSING_REFERENCE\`, \`CITE_NEVER_CITED\`,
\`CITE_YEAR_MISMATCH\`, \`FORMAT_WARNING\`, \`DOCTOR_CHECK_FAILED\`, the \`APA7-*\` rule IDs, and the IEEE codes
\`OUT_OF_ORDER\`, \`MISSING_REF\`, \`NUMBER_GAP\`, \`DUPLICATE_ENTRY\`, \`UNCITED_ENTRY\` and \`MISSING_FIELD\`.

New fields may be added in a minor release. Removing or renaming one requires \`ghostize.result/v2\`.
`;

export const LIMITATIONS = `# What these checks cannot determine

- **Fact comparison** checks that facts survived an edit. It does not check that they are true. It does not notice two
  values swapped between subjects, changed names, negations, or numbers written as words.
- **Protected facts** are found by pattern. An unusual format can be missed, so an empty list does not prove that a text
  has no facts.
- **Hidden characters** do not show who or what wrote a text. Word processors and websites add them too. Watermarks
  carried by word choice are not detected or changed.
- **Writing rhythm** is descriptive and tuned for English prose. It cannot establish authorship, and short samples are
  less reliable.
- **Citation matching** compares a text with its own reference list. It does not check that a source exists or supports
  a claim.
- **Reference formatting** reports missing data and never invents it. Check uncertain entries against the source.
- **False-positive estimates** follow from the rates you enter. They are not measurements of a named detector.

Each call accepts up to 40,000 characters across all text inputs. Split longer texts by section.
`;
