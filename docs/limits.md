# What I measured, and the limits

## What I measured

These numbers come from the tests. The tests run the server and the hook with the same commands that the agent uses. **They are not a measure of a full agent session.** The numbers count what the agent reads. They do not count the script that it writes. The README also gives the first line in tokens: an estimate, with 4 characters for one token.

| Test, all with fake data | At the source | Read by the agent |
|---|---|---|
| A door: demo API, 1,000 deals, 10 pages | 362,478 characters | under 250 characters |
| A connector: demo, 1,000 deals, 10 pages | 363,126 characters | 3,096 |
| A connector: shape of the Pipedrive API, 900 deals, 18 pages | 451,088 | under 6,200 |
| A connector: shape of the HubSpot API, 900 deals, 9 pages | 307,010 | under 3,200 |
| A connector: shape of the Salesforce connector, 900 deals, 18 pages | 564,489 | under 6,600 |

Every answer of the test scripts was right. Those scripts are fixed: the tests do not check what an agent writes. I built the CRM tests from the public API docs: these numbers do not come from a real account.

In two full sessions of the demo with Claude Code 2.1.358, the agent wrote its own script: the result had 337 and 360 characters. With the answer of the tool `door`, which it read when it added the door, the agent read about 5,500 characters.

Every connector page in these tests has under 50,000 characters. Over that size, Claude Code itself saves a result to a file and gives Claude the path, unless the connector sets a higher limit.

On a Mac laptop, one hook takes about 25 milliseconds, and one script on 1,000 records about 20. The hook of a later page waits up to 0.4 seconds for the page before it, when its table is not there yet.

## Limits

- I ran it in full sessions of Claude Code only: not in Codex or OpenCode yet. The tests speak MCP to the server, and they give the hook a string or a list of text blocks: the two shapes that I saw in real session files.
- I wrote the two setup lines for Codex and OpenCode from the documentation of each agent. An agent can hide your environment from an MCP server: in Codex, name `SIEVEBOX_ALLOW` and the keys of your doors in `env_vars`.
- Without Deno, the plugin for Claude Code turns itself off and says so at the start of the session.
- The doors `pipedrive`, `hubspot` and `meta_ads` come from the public documentation.
- With `--strict-mcp-config`, Claude Code (2.1.358) loads the skills and the hooks of a plugin, and not its server: the tools `run`, `door` and `stats` are missing. Then name the server yourself in your `--mcp-config` file, with `sievebox.sh` as its command. This works for the doors. I did not test the connector results in that setup.
- A key that expires and must be renewed (OAuth) is not handled. A door takes a key that lasts: an API token, the token of a private app.
- A database needs its command line program on your machine. A SQLite file needs none.
- The note of a door follows each list: a path with its filters. It knows the last answer of a list, and the total when the source gives one. When a source gives no sign of a next page, the note says "there may be more" after a full page: as many records as the script asked for, a usual number such as 50 or 100, or as many as the page before. After another number, it says nothing. A total that is not bigger than any page gives no sign, because it can count one page only. It ends the list when the script asked for more records than came. A full page is a doubt also when the door names a mark that never came: that name can be wrong. A list inside a record, such as the orders of each customer, gets no alert, but when the answer holds only that record. If a script skips a page in the middle with `get()`, nothing says so: `all()` reads every page. The note shows a part of a path or of a filter only when the script wrote it: a part that comes from a record shows as `...`.
- If a script turns the pages of a list by hand, the note must know what turns them: the parameter that the door names in `pages`, the link that the source gave, or a parameter with a usual name. Such a name holds a mark of the source (`cursor`, `page_token`, `after`), the id of the last record (`starting_after`, `since`) or a whole number (`page`, `offset`, `start`, `skip`). With another name, the note counts each page as a list and says NOT COMPLETE: name that parameter in `pages`. A number that stands in the path, or deep in an object that holds more than arguments, gives the same warning. Two lists that differ only by a number under a usual name, such as `page: 12` and `page: 57` for two pages of a site, count as one.
- Some sources count their pages from 0. If the first question asks such a source for page 1, nothing says that page 0 is missing, unless the source gives a total. The same for page 1, when a first question with no number comes before page 2.
- It is tested on macOS and on Linux (Debian 13). On Windows it needs Git Bash, and I did not test it.
- A connector result over 50,000 characters: Claude Code saves it to a file. I did not check which of the two acts first. If Claude Code does, sievebox leaves that result alone.
- A subagent that does not have the tool `run` cannot use a table. The card tells it to say so.
- If a connector turns its pages in a way that sievebox cannot prove, each page gets its own table. So does a cursor, or a link with a page number, that comes back without the filters of the first call: some sources then read another list. So does page 2 when it asks for another number of records than page 1, and a link that two searches got. One run takes 20 tables at most.
- In the arguments of a connector, a number in `from` or `after` can be a place or a person. sievebox takes it for a place when the search began with `from: 0`, or when the number goes on right after a first page. So the search for person 100, right after 100 records of everybody, can go into their table.
- `all()` stops with an error when two pages hold the same ids in the same order. This also stops a report that gives the same campaigns on each page, for another day: the error then says to write the loop with `get()`. Some sources, such as the posts of WordPress, answer an error after their last page: `all()` takes it as the end when the page before said that it was the last one, and counted no more records than came. When only a header says so, that page must also be shorter than the first one: GitHub gives 40,000 stars at most, and the last page that it gives is full. If not, `all()` stops with that error. The search of GitHub does so: it counts every result, and gives 1,000 at most. Then take a part, with `{ max: 1000 }`, or write the loop with `get()`.
- A list can move while a script reads it: a new record at the top pushes the others down. One record then comes on two pages, and the note says "SOME RECORDS CAN COME TWICE" when the ids show it. A report gives the same ids for each day, and it can get this note too: when one day takes two pages or more, and the source gives no total. If a record goes away, the next page can miss one: nothing says so, unless the source gives a total.
- An empty page ends a list. If a source gives one by mistake in the middle, with no error, no message and no total, nothing says so.
- `all()` gives an empty list when the first page says that it is empty: it sends nothing, it counts 0 records, or it gives `null` for the list and says that nothing comes after. If not, a first page with no list is an error: the door can name a wrong place.
- A warning can be wrong on the safe side. A connector that returns a short page in the middle of a list, and does not say where the next one starts, gets "A PAGE IS MISSING". A door can say NOT COMPLETE for one record that holds a `total` and a list of its own, for an empty last page that holds a name that no page before had, for two GraphQL searches at the same time that give the same cursor, for one more question after a whole read, and for a source that gives a next page on its last page too, when nothing else in that answer says that the list ends. A total of whole thousands says nothing there: it can be a cap. An error beside a list gets its warning also when the list is whole, as in a job that failed and gives all its steps. A short text gets its warning also when it is the right answer: a translation, a web page, or "No transactions found".
- A table that got no page for a day is deleted at the next session start, also when its session is still open.
- Two sessions at the same time share one sign that the server runs. If the server of one session stops, that session can get a card that it cannot use.
- Another plugin that rewrites connector results can conflict with sievebox. I did not test this.
- If your shell profile prints text, Claude Code can ignore the answer of a hook. Claude then gets the full result.
- If the server is killed while a script loops with no pause, or while a SQLite file answers a long query, that work can stay. This needs a hard kill of the server itself.
- When a script ends, a door with a program gets 5 seconds to stop that program. If the door is busy for longer, the program can go on to its own end.
- The path of the data folder comes from your home folder. If it holds a comma or a quote, sievebox stays off. If it holds `$(...)` or a backtick, the shell of a hook reads it as a command.
