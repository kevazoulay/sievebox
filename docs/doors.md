# Doors

A door is one source that a script can read: an API, a SQLite file, or another database behind its program. It is one small file in the data folder of sievebox. It holds no key: only the name of the environment variable that holds the key.

Say: *Add Pipedrive to sievebox.* In Claude Code you can also type `/sievebox:add pipedrive`.

## An API

```json
{
  "name": "pipedrive",
  "about": "Pipedrive CRM: deals, persons, organizations, activities",
  "url": "https://api.pipedrive.com",
  "key": { "env": "PIPEDRIVE_API_TOKEN", "in": "header", "name": "x-api-token" },
  "read": ["GET /api/v2/**", "GET /v1/**"],
  "pages": { "list": "data", "next": "additional_data.next_cursor", "send": "cursor" },
  "notes": "The main lists, the biggest page, the traps of this API."
}
```

| Field | What it says |
|---|---|
| `url` | The address of the API. The door reaches this host only. |
| `key` | The name of the variable that holds the key, and where the key goes: `header`, `query`, `bearer` or `basic`. |
| `read` | What a script can ask: `GET` paths, and a `POST` path only when it reads, such as a search. A `POST` rule ends with a fixed word: no `**`. |
| `pages` | Where the answer holds its list, and how the next page is asked. In a list of links, the name of a link is its relation: `links.next.href`. |
| `notes` | What the agent must know: the main lists, the biggest page, the traps. |
| `headers` | 1 to 5 fixed values, for an API that refuses a request that does not name its application: `"headers": { "x-app": "my-project" }`. These values are not secret. |

## A SQLite file

```json
{ "name": "shop", "about": "orders and customers", "sqlite": "/Users/me/data/shop.db", "notes": "Table orders: id, customer, total." }
```

`sqlite` is the whole path of one file: it starts with `/`, and `~` is not read. You need no program: the door reads the file with the SQLite engine of Deno. This needs Deno 2.5.6 or later. The door cannot change the records, and it reads no other database.

- The path is the real one. If the file is a link, or a folder above it is, the door refuses and says the real path: save the door again with it. On macOS, `/tmp/x.db` is really `/private/tmp/x.db`.
- For a database in WAL mode, the engine makes two small files beside it while it reads: `-shm` and `-wal`.
- A number that is not finite comes as its text, such as `"Infinity"`. A blob comes as its size.
- A text that holds a zero byte comes cut at that byte, and bytes that are not UTF-8 come as the mark `�`: the engine of Deno reads a text this way. For such a column, select `hex(column)`.
- A query stops after 60 seconds. The door then stops for the rest of that script.

## Another database

The door says which program to use, and how it connects. It holds nothing more:

```json
{ "name": "shop", "about": "orders and customers", "command": ["psql", "-h", "db.example.com", "-U", "reader", "-d", "shop"] }
```

sievebox writes the rest of the command: the query, the format, a session that only reads, and the options that turn off the other powers of the program. The agent shows you the whole command before you open the door.

| Program | How it connects, for example | The options that a door can hold |
|---|---|---|
| `psql` | `["psql", "-h", "db.example.com", "-U", "reader", "-d", "shop"]` | `-h` `--host`, `-p` `--port`, `-U` `--username`, `-d` `--dbname` |
| `mysql` | `["mysql", "--login-path=shop", "-D", "shop"]` | `-h` `--host`, `-P` `--port`, `-u` `--user`, `-D` `--database`, `-S` `--socket`, `--protocol`, `--ssl-ca`, `--ssl-mode`. First only: `--defaults-group-suffix` or `--login-path` |
| `mariadb` | `["mariadb", "--defaults-group-suffix=_shop"]` | The same, with `--skip-ssl` and `--skip-ssl-verify-server-cert` in place of `--ssl-mode` and `--login-path` |
| `clickhouse` | `["clickhouse", "--host=db.example.com", "--secure", "-u", "reader"]` | `-h` `--host`, `--port`, `-u` `--user`, `-d` `--database`, `-s` `--secure` |
| `trino` | `["trino", "--server=https://trino.example.com", "--user=reader", "--catalog=pg", "--password"]` | `--server`, `--user`, `--catalog`, `--schema`, `--client-request-timeout`, `--password` (alone) |

- A long option is written `--host=value`. A short one takes its value as the next argument: `"-h", "value"`. Each option stands once.
- The program is a plain name, which your `PATH` finds, or a whole path that starts with `/`. With a path, the door starts that very file: you must know it. If that file is a script of your own, it must start the real program with `exec`: the door can stop only the program that it started.
- A value is one plain word (letters, digits and `_ . : @ -`) or a whole path from `/`: `~/ca.pem` and `./ca.pem` are refused. Only a path can hold a space. An address such as `postgresql://...` is refused in every option but one: `--server` of `trino` takes `http://` or `https://`, a host, and if needed a port and a path.
- The command holds no password. The program reads it from its own place: `PGPASSWORD` or `~/.pgpass`, `MYSQL_PWD` or `~/.my.cnf`, `CLICKHOUSE_PASSWORD`, `TRINO_PASSWORD` (with the option `--password`).
- **Use an account that can only read.** `psql` refuses to work for a superuser.
- A query stops after 55 seconds (`psql`, `mysql`, `mariadb`) or 60 seconds. A door runs four queries at once, and the others wait.
- A query has 100,000 bytes at most.
- Two columns with one name are an error, also in a SQLite file, because a record holds one value under one name. Give each column its own name with `AS`.
- An answer that the door cannot read with certainty is an error, and not a guess.
- A value that is not text in UTF-8, such as a column of bytes in `clickhouse`, is an error too: it would come back damaged. Select its hex form, such as `hex(column)`.
- What the records do not say, for each program:
  - `psql`: NULL is null, and a text that is exactly `\N` comes as null too. An array comes as a text.
  - `mysql` and `mariadb`: a value of bytes (`BLOB`, `BINARY`, `BIT`) comes as its hex form, such as `0x01`. `CAST(column AS CHAR)` gives its text, and `column + 0` gives a `BIT` as a number. A zero byte in a text comes as a space.
  - `clickhouse`: a setting in the profile of the account can cut or change an answer with no word, such as `limit`, `offset`, `additional_result_filter`, or `max_result_rows` with `result_overflow_mode='break'`. The door cannot change a setting: give it an account with a plain profile. NaN and infinity come as no value (null). A map that holds one key twice keeps the last one.
  - `trino`: NULL comes as an empty text. An array or a map comes as a text.
- A program can give a number as a text. Use `Number()` before you add:
  - `psql`: every value is a text, `"42"` and `"12.50"`. True is `"t"`.
  - `mysql` and `mariadb`: every value is a text.
  - `clickhouse`: a number is a number. A number that JavaScript cannot hold exactly, such as an id of 19 digits or a long decimal, stays a text.
  - `trino`: every value is a text, `"42"` and `"12.50"`. True is `"true"`.
- In `clickhouse`, an account with the setting `readonly=2` gives an error. Use `readonly=1`.
- In `trino`, a certificate store goes in `~/.trino_config`, and not in the door. After a query that fails, its transaction can stay open in the server for some minutes.

I ran the real programs: psql 17.12, mysql 8.4.13, mariadb 11.4.14, clickhouse 26.12.14.7 and trino 484 (without a password: that needs TLS). To run them again with Docker: `test/lab/up.sh`, then `deno task lab`. These programs are not in the list: `sqlcmd` (its language needs no `;` between two statements, so no check can tell that a query is only one), `cypher-shell` (what it prints cannot be read without errors), and `bq`, `snowsql`, `snow` (I have no account to test them).

## In a script

`sources.pipedrive.all("/api/v2/deals")` gives every record of a list, all its pages. A list that does not end after 100,000 records or 500 pages is an error, because a part of a list looks like the whole list: `all(path, params, { max: 1000 })` takes the first records only. A list that turns its pages by an offset or by a page number ends at an empty page, or at an error when the page before said that it was the last one. If the source gives an error there and said nothing before, write the loop with `get()`. One script can read several sources and join them: the deals of a CRM with the rows of a database. `describe(records)` shows the fields with masked values, so the agent learns a source without reading it.

The server uses an answer of a source again for ten minutes: the next script does not ask the source again. `get(path, params, { fresh: true })` asks it again. Two kinds of answers are never used again: those of a scroll, where the same question gets the next page, and those that say "running" or "pending". So a script can ask the same question until the source has done its work. If it stops before that, the note says "NOT COMPLETE: the source did not finish its work". If a script reads one page of ten, the note says: "NOT COMPLETE: the last answer of /deals said that more pages exist". If a script catches an error and goes on, the note counts it: "1 question got an error". A busy source can also answer "Too many requests" as if all went well: the note then says "1 answer with no record, but a message or a text: check it". If more records came than the source counts, or if two page numbers gave the same page, it says that some records come twice.

## The pass

A door is saved closed. Only you can open it: you put its pass in `SIEVEBOX_ALLOW`, in the environment of your agent (in Claude Code: the `env` block of `~/.claude/settings.json`), and you start the agent again. Several doors: one pass after the other, with commas.

`pipedrive@3e5849e29c40c7819cbd3c9d18a4eea6` is a pass: the name of the door, and a fingerprint (the first 32 characters of a SHA-256 hash) of where it leads, which key and which fixed headers it sends, what it reads, its file or its command, and its `about` field. If any of these changes, the pass changes, and the door is closed again. The `pages` and `notes` fields are not in the fingerprint: an agent can change them on an open door.

## The doors that are ready

`demo`, `museum`, `pipedrive`, `hubspot` and `meta_ads`. I wrote `pipedrive`, `hubspot` and `meta_ads` from the public documentation. `meta_ads` takes an access token with the permission `ads_read` only: a long-lived one lasts about 60 days.

The door `museum` reads the public API of the Art Institute of Chicago. It needs no key and no account:

```sh
SIEVEBOX_ALLOW=museum@96a69cf624523fc3b120fcbb3b5097a6 claude --plugin-dir .
```

Say: *Add the museum door to sievebox. Then search the word "wheat" and take the first 100 results only. Which of these artworks are on view right now and were started before 1900?*

The answer changes with the collection. On 30 December 2026 it was 17 artworks.

## Where the doors are

In Claude Code, the doors are in the data folder of the plugin. With `sievebox.sh`, the data folder is `~/.sievebox`. `SIEVEBOX_DATA` names another one.

To remove the plugin: `/plugin uninstall sievebox`. This deletes its data folder too, with your doors, if this is its only installation and you do not choose to keep the data.
