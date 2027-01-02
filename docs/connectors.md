# Connector results in Claude Code

You have a connector and no door for it? In Claude Code, sievebox catches the big results of a connector too.

1. A connector returns a list of records of 8,000 characters or more.
2. sievebox saves the records in its data folder. Claude gets a card in their place:

```
[sievebox] 100 records saved in the new table "list-deals-48191f25". You do not see them: the values below are masked.
Fields:
- id: number
- title: text, like "Aaaaaa Aaaa - aaaa aaaaa"
- value: number
- status: text, seen: "open", "lost", "won"
- person_email: text, like "aaaaaa.aaaa@aaaaaa.aaaaa..."
- close_time: text, like "9999-99-99A99:99:99A", can be empty
...
Around the records: {"success":true,"additional_data.next_cursor":"100"}
NOT COMPLETE: the source has more records. Get the next pages before you count or add.
To answer, call the tool mcp__plugin_sievebox_box__run with tables ["list-deals-48191f25"] ...
```

3. Claude gets the next pages. They go into the same table, and each next card is a few lines.
4. Claude writes a script. The box runs it on all the records.

This way costs more than a door: Claude still makes one call for each page. A door is better when you can have one.

## How sievebox keeps two searches apart

A table that mixes two searches gives a wrong sum, and nothing says so. The name of an argument proves nothing: `start` can be a place, and `page` can be an id. So a call joins a table only with a proof:

- its arguments are the arguments of a call of that table, but for one, and
- that one has the name of a page argument (`cursor`, `after`, `page`, `offset`), and it holds the mark that the source gave for its next page (a cursor, a link, the id of its last record), or a number that goes on with the pages (page 3 after page 2, offset 200 after offset 100), and
- for a mark, the first call of the table did not have that argument. The first page of a search has no cursor. If the first call has `page: "home"`, then `page` is a filter of that tool.

With a page number, the size of the page must stay the same: page 2 of 100 records does not come after page 1 of 50. Beside the link of a next page, an argument can be missing, but not say another thing. A link with a page number must name each filter of the first call: in Laravel, `?page=2` can leave them out, and it then leads to other records.

Without a proof, the call gets its own table.

## The note after each result

| What can go wrong | What Claude reads |
|---|---|
| The source has more pages, or its total is bigger than the table | "NOT COMPLETE" |
| The source gives a `total` that can be a count or an amount | "if it counts records, the list is NOT COMPLETE" |
| The last page is full, and the source says nothing of a next one | "there may be more records" |
| The source gives an error beside its records | "some of them can be missing" |
| The source gives some records while its query still runs | "the source did not finish its work" |
| One page of ten failed, and the sum looks right | "A PAGE IS MISSING" (with page numbers and offsets) |
| The table starts at page 3 | "THE FIRST PAGE IS NOT IN THIS TABLE: it starts at page 3" |
| The same records came in two calls | "200 OF THEM COME IN TWO CALLS" |
| Two calls hold records with no id that look the same, or one id with other values | "7 OF THEM CAN COME TWICE" |
| The same search ran again later, or a page changed at the source | The old pages leave the table, and the card says so |
| The table is old | "saved 3 hours ago" |

## What it leaves alone

- A result under 8,000 characters, unless it is one more page of a table.
- Text to read: a list where more than half of the characters are sentences, or with a field named `text`, `body`, `snippet`, `subject`, `content`, `message`, `transcript` or `html` that holds sentences. Emails, chat messages, transcripts.
- A single record, an image, an error.
- A result with more than one big list.
- A list that is not JSON objects: CSV, a list of lists such as a spreadsheet, a markdown table.
- Every result when `CLAUDE_CODE_EXPERIMENTAL_CODE_MODE` is `1`. With Code Mode, a script already reads the result.
- Every result when the sievebox server does not run.

sievebox keeps one list as records. What the result holds around that list, up to a fifth of its size, is saved too: a script reads it in `around`. `/sievebox:stats` shows the last results and why sievebox left one alone.

## Settings

Two environment variables exist, for the connector results in Claude Code. Set them in the shell that starts Claude Code, or in the `env` block of `~/.claude/settings.json`:

- `SIEVEBOX_SKIP`: connectors to leave alone, as parts of tool names. Example: `"slack,notion"`.
- `SIEVEBOX_QUIET`: set it to `1` to hide the line that sievebox shows after each filtered result.
