# Ghostize text checks

These tools compare, clean and lint text on this machine. They return exact results and never edit files.

| Task | Tool |
| --- | --- |
| Check that an edit kept every figure, date, quotation and citation | `compare_facts` |
| List the facts to protect before an edit | `list_protected_facts` |
| Find or remove invisible Unicode characters | `clean_hidden_characters` |
| Match in-text citations with the reference list | `check_citations` |
| Check or format IEEE, Chicago or CSE references | `lint_ieee_references`, `format_chicago_references`, `convert_cse_references` |
| Move an APA 6 reference list to APA 7 | `migrate_apa6_to_apa7` |
| Measure sentence length and variation | `analyze_writing_rhythm` |
| Work out how many detector flags are false positives | `calculate_false_positives` |

- Pass the exact original text. Never rebuild it from memory.
- Report each difference and ask before changing a figure, quotation or reference. Never invent missing reference data.
- `compare_facts` checks that facts were kept, not that they are true.
- No tool here can show who or what wrote a text.
- Each call accepts up to 40,000 characters. Split longer texts by section.
