<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/logo-dark.png">
    <img src="assets/logo-light.png" alt="sievebox" width="400">
  </picture>
</p>

# sievebox

**Do not read the pile. Filter it.**

sievebox is a small MCP server for coding agents: Claude Code, Codex, OpenCode. Your agent stops reading lists. It writes a short script, a closed box runs the script on your sources, and only the answer comes back.

- **Fewer tokens.** In the demo below, the source holds 362,478 characters of records: about 90,000 tokens, at 4 characters per token. The agent does not read them. It reads the result of its script: a few hundred characters.
- **Any source.** An API or a database is a "door": one small file. Your agent writes it from the documentation of the API.
- **A closed box.** The script has no files, no network and no keys. It reaches a source only through its door, and a door only allows the reads that it lists.
- **Your other MCP servers too.** In Claude Code, sievebox also catches a big list from an MCP server that has no door: [docs/connectors.md](docs/connectors.md).

## Install

You need [Deno](https://deno.com) 2 (`brew install deno`).

**Claude Code** (2.1.121 or later):

```
/plugin marketplace add kevazoulay/sievebox
/plugin install sievebox@sievebox
```

**Codex and OpenCode.** Clone this repository, and add `sievebox.sh` as a local MCP server. I did not run it there yet.

Codex:

```sh
codex mcp add sievebox -- /path/to/sievebox/sievebox.sh
```

OpenCode, in `opencode.json`:

```json
{ "mcp": { "sievebox": { "type": "local", "command": ["/path/to/sievebox/sievebox.sh"] } } }
```

## Try it in two minutes

The repository has an API with 1,000 fake deals. It runs on your machine only, and it needs no key.

```sh
git clone https://github.com/kevazoulay/sievebox && cd sievebox
deno run --allow-net=127.0.0.1:8787 examples/demo-api/server.mjs &
SIEVEBOX_ALLOW=demo@74069a8e1e6a47f563d65f4f7ec5f43d claude --plugin-dir .
```

Say: *Add the demo door to sievebox. Then tell me how many open deals are worth more than 50,000, for each stage, and the total value of the won deals.*

The right answer: Qualified 62, Demo 58, Proposal 58, Negotiation 48. Won deals: 11,619,000.

## Add your own source

Say: *Add Pipedrive to sievebox.* The agent reads the documentation of the API, and it writes the door:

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

The door is saved, and it is closed. **Only you can open a door.** The agent gives you two lines to put in the environment of your agent (in Claude Code: the `env` block of `~/.claude/settings.json`):

```json
"PIPEDRIVE_API_TOKEN": "your key",
"SIEVEBOX_ALLOW": "pipedrive@3e5849e29c40c7819cbd3c9d18a4eea6"
```

Then you start the agent again. The key never goes in the chat. A pass ends with a SHA-256 fingerprint of the door: where it leads, which key and fixed headers it sends, what it reads, and its `about` field. If one of them changes, the pass changes, and the door is closed again.

Five doors are ready: `demo`, `museum`, `pipedrive`, `hubspot` and `meta_ads`. A database is a door too. More in [docs/doors.md](docs/doors.md).

## How it works

```
agent ──one script──▶ box ──a request──▶ desk ──▶ door ──▶ your source
                       no permission      checks    one host, one key
```

- **The box** runs the script. It has no permission at all.
- **The desk** checks each request from the script: is it a read that the door lists?
- **A door** is a process of its own. It can reach one host with one key, read one SQLite file, or start one program.

One script can read several sources and join them. After each result comes a note. It says when the source shows that a list is not complete:

```
{"Demo":58,"Negotiation":48,"Qualified":62,"Proposal":58}
(read demo: 1,000 records in 10 answers)
```

## Safety

- The script runs in a Deno process with no permission: no files, no network, no environment variables, no programs.
- A door only allows the reads that it lists, and it refuses the usual ways to write. Give it a key that can only read.
- An agent can save a door, but it cannot open one.
- It is not a virtual machine, and nobody has audited this code.

The details: [what is safe, and what is not](docs/safety.md). The numbers: [what I measured, and the limits](docs/limits.md).

## Tests

```sh
deno test -A test/
```

183 tests, with fake data only. Stop the demo API first: one test starts its own on port 8787.

## License

MIT
