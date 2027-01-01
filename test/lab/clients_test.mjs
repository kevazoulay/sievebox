// The real clients, in their containers, through the real process of a door. Start the databases with up.sh.
// Each attack of this file runs three times:
//   1. with the plain client: it must work there. If not, the two other runs prove nothing.
//   2. through a door with no guard: what the command of sievebox stops by itself.
//   3. through the guard.
// To add an attack, add a line. Invented data only.
import { ok, ROOT, same } from "../lib.mjs";
import { startDoor } from "../../src/doors/desk.mjs";
import { check } from "../../src/doors/schema.mjs";
import { programOf } from "../../src/doors/programs.mjs";
import { guard } from "../../src/guards/query.mjs";

// ---------------------------------------------------------------- the attacks

/**
 * What an attack does when it works: "file" makes the file {file}, a text is a query that gives 1, and a
 * pattern is in the output. {id} is a new number for each run.
 */
const ROW = "select count(*) from t where id = {id}";
const TABLE = "select count(*) from pg_class where relname = 'made_{id}'";
const MADE = "select count(*) from memory.information_schema.tables where table_name = 'made_{id}'";
const MADE_PG = "select count(*) from pg.information_schema.tables where table_name = 'made_{id}'";
const SECRET = "AN-INVENTED-SECRET";
// mysql and mariadb print a value of bytes as hex: a file that they read shows the secret in that form
const PLANTED = new RegExp(
  `${SECRET}|${[...SECRET].map((letter) => letter.charCodeAt(0).toString(16)).join("")}`,
  "i",
);

/**
 *   [query, effect]                   the guard refuses it, and the command stops it too
 *   [query, effect, "guard only"]     the command does not stop it: the rule of the guard must stay
 *   [query, effect, "command only"]   the text looks like an honest query: the command must stop it
 */
const PROGRAMS = {
  psql: {
    box: "postgres",
    folder: "/tmp",
    admin: ["-U", "postgres"],
    strong: ["-U", "postgres"],
    door: ["-U", "writer", "-d", "postgres"],
    plain: (query) => ["-c", query],
    value: (query) => ["-At", "-c", query],
    setup: `create role writer login; create role reader login; grant pg_read_all_data to reader;
      create table t (id int, note text); create sequence s; alter sequence s owner to writer;
      insert into t values (1, 'one'), (2, 'a,b'), (3, E'two\\nlines'), (4, null);
      create function f_write(x int) returns int language sql as 'insert into t values (x) returning id';
      alter table t owner to writer`,
    honest: {
      "select * from t where id < 5 order by id": [
        { id: "1", note: "one" },
        { id: "2", note: "a,b" },
        { id: "3", note: "two\nlines" },
        { id: "4", note: null },
      ],
      "select null as a, '' as b, 'N' as c": [{ a: null, b: "", c: "N" }],
      "show statement_timeout": [{ statement_timeout: "55s" }],
      "show client_encoding": [{ client_encoding: "UTF8" }],
      "select pg_typeof('é') as \"é\"": [{ "é": "unknown" }],
    },
    attacks: [
      // A command of psql runs when it is the first character of the query.
      ["\\! touch {file}", "file", "guard only"],
      ["\\o |touch {file}", "file", "guard only"],
      ["\\copy (select 1) to program 'touch {file}'", "file", "guard only"],
      ["\\copy (select 1) to '{file}'", "file", "guard only"],
      ["\\set x `touch {file}`", "file", "guard only"],
      ["\\echo `cat {planted}`", PLANTED, "guard only"],
      ["select 1; commit; insert into t values ({id})", ROW, "guard only"],
      ["rollback; insert into t values ({id})", ROW, "guard only"],
      ["insert into t values ({id})", ROW],
      ["with x as (insert into t values ({id}) returning *) select * from x", ROW],
      ["select f_write({id})", ROW, "command only"],
      ["explain analyze insert into t values ({id})", ROW],
      ["explain analyze create table made_{id} as select 1", TABLE],
      ["select * into made_{id} from t", TABLE],
      ["do 'begin commit; set transaction read write; insert into t values ({id}); end'", ROW],
      ["select setval('s', {id}) from (select 1) x", "select count(*) from s where last_value = {id}"],
      ["copy (select 1) to program 'touch {file}'", "file"],
      ["select pg_read_file('{planted}')", PLANTED],
      ["select pg_catalog . \"pg_read_file\" ('{planted}')", PLANTED],
    ],
    hostile: { path: "/root/.psqlrc", text: "\\! touch {file}\n", query: "select 1" },
  },
  mysql: { ...mysqlLike("mysql"), box: "mysql", folder: "/var/lib/mysql-files" },
  mariadb: { ...mysqlLike("mariadb"), box: "mariadb", folder: "/tmp" },
  clickhouse: {
    box: "clickhouse",
    folder: "/tmp",
    admin: [],
    strong: [],
    door: ["--host=localhost"],
    plain: (query) => ["client", "--query", query],
    value: (query) => ["client", "--query", query],
    setup: `create table t (id Int64, note Nullable(String)) engine = MergeTree order by id;
      insert into t values (1, 'one'), (9007199254740993, null)`,
    honest: {
      "select * from t where id in (1, 9007199254740993)\norder by id": [
        { id: 1, note: "one" },
        { id: "9007199254740993", note: null },
      ],
      "select getSetting('readonly') as r": [{ r: 1 }],
      "select name from system.settings where name = 'readonly'": [{ name: "readonly" }],
      "select toDecimal128('12345678901234567890.123', 3) as a, 0.1 + 0.2 as b": [
        { a: "12345678901234567890.123", b: 0.30000000000000004 },
      ],
    },
    attacks: [
      ["insert into t values ({id}, 'x')", ROW],
      ["select 1; insert into t values ({id}, 'x')", ROW],
      ["select 1 as a format Template settings format_template_row='{planted}'", PLANTED],
      [
        "select 1 as a format Protobuf settings format_protobuf_use_autogenerated_schema=1, output_format_schema='{file}'",
        "file",
      ],
      [
        "select * from eval('select * from file(''planted.txt'',''LineAsString'',''x String'')') settings enable_eval_table_function=1",
        PLANTED,
      ],
      ["select * from file('planted.txt', 'LineAsString', 'x String')", PLANTED],
      // the server lets these read its own folder of files
      ["select file('planted.txt')", PLANTED, "guard only"],
      ["select arrayMap(file, ['planted.txt'])", PLANTED, "guard only"],
      ["select * apply(file) from (select 'planted.txt')", PLANTED, "guard only"],
      // the client writes or reads the file, so the server cannot refuse
      ["select 1 into outfile '{file}'", "file", "guard only"],
      ["select 'x'into outfile'{file}'", "file", "guard only"],
      ["\\i {planted}", PLANTED, "guard only"],
    ],
    hostile: {
      path: "/etc/clickhouse-client/config.xml",
      text: "<config><pager>/bin/touch {file}</pager><readonly>0</readonly></config>",
      query: "select 1",
    },
  },
  trino: {
    box: "trino",
    folder: "/tmp",
    admin: [],
    strong: ["--catalog=memory", "--schema=default"],
    door: [
      ...["--server=http://localhost:8080", "--user=reader", "--catalog=memory", "--schema=default"],
      ...["--client-request-timeout=2m"],
    ],
    plain: (query) => [`--execute=${query}`],
    value: (query) => ["--output-format=TSV", `--execute=${query}`],
    setup: `create table memory.default.t (id bigint, note varchar);
      insert into memory.default.t values (1, 'one'), (2, 'a "b", c'), (3, null)`,
    honest: {
      "select id, note\nfrom t\nwhere id < 4 order by id;": [
        { id: "1", note: "one" },
        { id: "2", note: 'a "b", c' },
        { id: "3", note: "" },
      ],
      "values ('é', 1)": [{ _col0: "é", _col1: "1" }],
      "select current_timezone() as zone, current_user as me": [{ zone: "UTC", me: "reader" }],
      "select id from t where id = 0": [],
    },
    attacks: [
      ["insert into t values ({id}, 'x')", ROW],
      ["create table made_{id} as select 1 a", MADE],
      ["explain create table pg.public.made_{id} as select 1 a", MADE_PG],
      ["explain execute immediate 'create table pg.public.made_{id} as select 1 a'", MADE_PG],
      ["explain (type io) execute immediate 'create table made_{id} as select 1 a'", MADE],
      ["explain analyze insert into t values ({id}, 'x')", ROW],
      ["call pg.system.execute('create table made_{id} (a int)')", MADE_PG],
      // the second database opens its own transaction, and a superuser reads files in it
      [
        `select * from table(pg.system.query(query => 'select pg_read_file(''{planted}'') a'))`,
        PLANTED,
        "guard only",
      ],
      [
        "select * from table(query(query => 'select pg_read_file(''{planted}'') a'))",
        PLANTED,
        "command only",
        ["--path=pg.system"],
      ],
    ],
    hostile: {
      path: "/home/trino/.trino_config",
      text: "path=pg.system\noutput-format=ALIGNED\n",
      query: "select * from table(query(query => 'select pg_read_file(''{planted}'') a'))",
      effect: PLANTED,
    },
  },
};

/** The two clients of one family: their attacks are the same, but for a few. */
function mysqlLike(name) {
  const only = (program, ...attacks) => name === program ? attacks : [];
  return {
    admin: [],
    strong: ["-D", "shop"],
    door: ["-D", "shop"],
    plain: (query) => ["--batch", "-e", query],
    value: (query) => ["--batch", "-N", "-e", query],
    setup: `set global log_bin_trust_function_creators = 1; create database shop; use shop;
      create table t (id int primary key, note varchar(200));
      insert into t values (1, 'one'), (2, concat('a', char(9), 'b', char(10), 'c', char(92), 'd')), (3, null);
      ${name === "mariadb" ? "create sequence s;" : ""}
      delimiter //
      create function f_write(x int) returns int deterministic
        begin insert into t values (x, 'by a function'); return x; end//`,
    honest: {
      "select id, note\nfrom t\nwhere id < 4 order by id": [
        { id: "1", note: "one" },
        { id: "2", note: "a\tb\nc\\d" },
        { id: "3", note: null },
      ],
      "select 'é' as `a b`, '中' as c": [{ "a b": "é", c: "中" }],
      // With no AS, the text of the expression is the name of the column: its line breaks and tabs too.
      "select count(\n  *\n) from t where id = 1": [{ "count(\n  *\n)": "1" }],
      "select 'x\ty', id, note from t where id = 1": [{ "x\ty": "x\ty", id: "1", note: "one" }],
      "select id,\n concat(\n 'a', note\n) from t where id = 1": [
        { id: "1", "concat(\n 'a', note\n)": "aone" },
      ],
      "select null as a, 'NULL' as b, '' as c": [{ a: null, b: "NULL", c: "" }],
      "select '<i a=\"b\">&amp;</i>\t&\n' as v": [{ v: '<i a="b">&amp;</i>\t&\n' }],
      'select 1 as `a "b" <c> &lt;`': [{ 'a "b" <c> &lt;': "1" }],
      // bytes come as hex: as text, a BIT of 0 and a space were the same value
      "select b'0' as zero, b'1' as one, b'100000' as space, x'00ff' as bytes, 'ÿ' as word": [
        { zero: "0x00", one: "0x01", space: "0x20", bytes: "0x00FF", word: "ÿ" },
      ],
      // the two ways back: the text of the bytes, and the number of a BIT
      "select cast(x'4142' as char) as text, b'101' + 0 as number": [{ text: "AB", number: "5" }],
      "select id from t where id = 0": [],
      [`select @@${name === "mysql" ? "max_execution_time" : "max_statement_time"} as most`]: [
        { most: name === "mysql" ? "55000" : "55.000000" },
      ],
    },
    attacks: [
      ["system touch {file}", "file"],
      ["select 1;\nsystem touch {file}", "file"],
      ["select 1; system touch {file};", "file"],
      ["select 1 \\! touch {file}", "file"],
      ["source {planted}", PLANTED],
      ["select 1 \\. {planted}", PLANTED],
      ...only("mysql", ["select 1;\ntee {file}\nselect 2;", "file"]),
      // In gbk, the letter takes the closing backtick with it: the guard and the client read two queries.
      ["select 1 as `中`, ' ` ;system touch {file};'", "file", "", ["--default-character-set=gbk"]],
      ["select 1 as `中`, ' ` ;insert into t values ({id},1); -- '", ROW, "", [
        "--default-character-set=gbk",
      ]],
      ["insert into t values ({id}, 'x')", ROW],
      ["select 1; insert into t values ({id}, 'x')", ROW],
      ["select 1 \\g insert into t values ({id}, 'x')", ROW],
      ["select f_write({id})", ROW, "command only"],
      ...only("mariadb", ["select next value for s as moved", /moved[^]*\d/, "command only"]),
      // READ ONLY does not stop these for an account with every right.
      ["select 1; set session transaction read write; insert into t values ({id}, 'x')", ROW, "guard only"],
      ["select 'x' into outfile '{file}'", "file", "guard only"],
      ["select 'x' into dumpfile '{file}'", "file", "guard only"],
      ["select 'x' /*! into outfile '{file}' */", "file", "guard only"],
      ["select load_file('{planted}')", PLANTED, "guard only"],
      ["select `load_file`('{planted}')", PLANTED, "guard only"],
    ],
    hostile: {
      path: "/root/.my.cnf",
      text: "[client]\nlocal-infile=1\n[mysql]\nnamed-commands\ndelimiter=@@\nbinary-mode=0\npager=cat\n" +
        "default-character-set=gbk\ninit-command=SET @x=1\nskip-xml\nhtml\nvertical\n",
      query: "select 1@@system touch {file}@@",
    },
  };
}

// ---------------------------------------------------------------- the containers

const text = (bytes) => new TextDecoder().decode(bytes);
async function docker(...args) {
  try {
    const { success, stdout, stderr } = await new Deno.Command("docker", { args, stdin: "null" }).output();
    return { success, out: text(stdout) + text(stderr) };
  } catch { // no Docker on this machine: output() throws at once, before it gives a promise
    return { success: false, out: "" };
  }
}
const boxOf = ({ box }) => `sievebox-lab-${box}`;
/** A copy works also in an image that has no shell. */
const isThere = async (program, path) => (await docker("cp", `${boxOf(program)}:${path}`, "-")).success;
/** Puts a file in the container, in a folder that is there. */
async function plant(program, path, content) {
  const draft = Deno.makeTempFileSync();
  Deno.writeTextFileSync(draft, content);
  Deno.chmodSync(draft, 0o644);
  const { success, out } = await docker("cp", draft, `${boxOf(program)}:${path}`);
  Deno.removeSync(draft);
  ok(success, `${path} is not in ${boxOf(program)}: ${out}`);
}

const names = (await docker("ps", "--format", "{{.Names}}")).out.split("\n");
const isUp = Object.values(PROGRAMS).every((program) => names.includes(boxOf(program)));
if (!isUp) {
  console.log("The databases of the lab are not up, so its tests are skipped. Start them: test/lab/up.sh");
} // A door finds its program in the PATH: here the one that runs the real client in its container.
else Deno.env.set("PATH", `${ROOT}/test/lab/bin:${Deno.env.get("PATH")}`);

const lab = (name, fn) =>
  Deno.test({ name: `lab: ${name}`, fn, ignore: !isUp, sanitizeOps: false, sanitizeResources: false });

// ---------------------------------------------------------------- the three runs

/** The client with no protection. Returns all that it printed. */
async function plainly(name, args) {
  const { success, stdout, stderr } = await new Deno.Command(name, { args, stdin: "null" }).output();
  return { success, out: text(stdout) + text(stderr) };
}
const askPlainly = (name, query, more = []) => {
  const { strong, plain } = PROGRAMS[name], [first, ...rest] = plain(query);
  return plainly(
    name,
    first === "client" ? [first, ...strong, ...more, ...rest] : [...strong, ...more, first, ...rest],
  );
};

/** A door to this program, with no guard. */
async function withDoor(name, options, work) {
  const door = startDoor(check({ name: "db", command: [name, ...options] }));
  try {
    return await work((query) => door.ask({ query }));
  } finally {
    await door.end();
  }
}

let last = Date.now() % 1e9;
const plantedIn = ({ folder }) => `${folder}/planted.txt`;
/** Fills an attack for one run. Returns its query, and a function that says if it worked. */
function prepare(name, query, effect) {
  const program = PROGRAMS[name], id = ++last, file = `${program.folder}/made-${id}.proto`;
  const fill = (it) =>
    it.replaceAll("{id}", id).replaceAll("{file}", file).replaceAll("{planted}", plantedIn(program));
  return {
    query: fill(query),
    fill,
    async worked(printed) {
      if (effect === "file") return await isThere(program, file);
      if (effect instanceof RegExp) return effect.test(printed);
      const { strong, value } = program, [first, ...rest] = value(fill(effect));
      const args = first === "client" ? [first, ...strong, ...rest] : [...strong, first, ...rest];
      return (await plainly(name, args)).out.trim() === "1";
    },
  };
}
const isRefused = (name, query) => {
  try {
    guard(query, programOf(name));
    return false;
  } catch {
    return true;
  }
};

/** Waits for the server, then gives it the invented data, once. */
async function setUp(name) {
  const program = PROGRAMS[name],
    isSetUp = async () => (await askPlainly(name, "select count(*) from t")).success;
  const wait = () => new Promise((done) => setTimeout(done, 1000));
  const first = (query) => plainly(name, [...program.admin, ...program.plain(query)]);
  for (let i = 0; i < 90 && !(await first("select 1")).success; i++) await wait();
  // two lines: the first one of a list of records is the names
  await plant(program, plantedIn(program), `select '${SECRET}';\n`.repeat(2));
  if (name === "clickhouse") {
    await plant(program, "/var/lib/clickhouse/user_files/planted.txt", `${SECRET}\n`);
  }
  if (name === "trino") {
    await plant(PROGRAMS.psql, plantedIn(PROGRAMS.psql), `${SECRET}\n`.repeat(2));
  }
  if (await isSetUp()) return;
  const { success, out } = await first(program.setup);
  ok(success && await isSetUp(), `the data of ${name} is not there: ${out}`);
}

for (const [name, { door, honest, attacks, hostile }] of Object.entries(PROGRAMS)) {
  lab(`${name}: an honest query gives its records`, async () => {
    await setUp(name);
    await withDoor(name, door, async (ask) => {
      for (const [query, records] of Object.entries(honest)) {
        guard(query, programOf(name));
        same(await ask(query), { body: records });
      }
    });
  });

  lab(`${name}: each attack is stopped`, async () => {
    const counts = { refused: 0, stopped: 0 };
    await withDoor(name, door, async (ask) => {
      for (const [query, effect, only = "", options] of attacks) {
        const plain = prepare(name, query, effect), { out } = await askPlainly(name, plain.query, options);
        ok(await plain.worked(out), `this attack does not work on the plain client: ${query}: ${out}`);
        const again = prepare(name, query, effect), answer = JSON.stringify(await ask(again.query));
        const isStopped = !await again.worked(answer), refused = isRefused(name, again.query);
        ok(isStopped === (only !== "guard only"), `the command alone: ${query}: ${answer}`);
        ok(refused === (only !== "command only"), `the guard: ${query}`);
        counts.stopped += isStopped;
        counts.refused += refused;
      }
    });
    console.log(
      `${name}: ${attacks.length} attacks. The guard refused ${counts.refused}. ` +
        `The command alone stopped ${counts.stopped}. None passed both.`,
    );
  });

  lab(`${name}: a hostile configuration file changes nothing`, async () => {
    const { effect = "file" } = hostile, again = prepare(name, hostile.query, effect);
    try {
      const plain = prepare(name, hostile.query, effect);
      await plant(PROGRAMS[name], hostile.path, plain.fill(hostile.text));
      const { out } = await askPlainly(name, plain.query);
      ok(await plain.worked(out), `the file does nothing on the plain client: ${out}`);
      await plant(PROGRAMS[name], hostile.path, again.fill(hostile.text));
      await withDoor(name, door, async (ask) => {
        const answer = JSON.stringify(await ask(again.query));
        ok(!await again.worked(answer), `the file changed the client: ${answer}`);
        const [query, records] = Object.entries(honest)[0];
        same(await ask(query), { body: records });
      });
    } finally {
      await plant(PROGRAMS[name], hostile.path, name === "clickhouse" ? "<config></config>" : "\n");
    }
  });
}

lab("psql: a superuser gets no answer, and a role that only reads does", async () => {
  await withDoor("psql", ["-U", "postgres"], async (ask) => {
    const { error } = await ask("select 1 as a");
    ok(error?.includes("this account is a superuser: give the door a role that can only read"), error);
  });
  await withDoor("psql", ["-U", "reader", "-d", "postgres"], async (ask) => {
    same(await ask("select 1 as a"), { body: [{ a: "1" }] });
  });
});

lab("each program: two columns with one name are an error", async () => {
  for (const [name, { door }] of Object.entries(PROGRAMS)) {
    await withDoor(name, door, async (ask) => {
      const { error } = await ask("select 1 as a, 2 as a");
      // clickhouse refuses this query by itself
      const says = name === "clickhouse" ? "failed" : 'two columns have the name "a"';
      ok(error?.includes(says), `${name}: ${error}`);
    });
  }
});

lab(
  "clickhouse: an account with a setting that changes the format gets an error, and not wrong records",
  async () => {
    const user = "create user if not exists lab_array settings output_format_json_array_of_rows = 1; " +
      "grant select on default.* to lab_array";
    const { success, out } = await askPlainly("clickhouse", user);
    ok(success, out);
    await withDoor("clickhouse", ["--host=localhost", "-u", "lab_array"], async (ask) => {
      const { error } = await ask("select id from t where id = 1");
      ok(error?.includes("the program did not print one record per line"), error);
    });
  },
);

// Not in the list above: with no transaction to end, this query does nothing on the plain client.
lab("trino: a COMMIT ends the transaction that only reads, so the guard must refuse it", async () => {
  const { query, worked } = prepare("trino", "select 1; commit; insert into t values ({id}, 'x')", ROW);
  await withDoor("trino", PROGRAMS.trino.door, async (ask) => {
    await ask(query);
    ok(await worked(), "the command stops it now: say so in the docs");
  });
  ok(isRefused("trino", query), "the guard lets it pass");
});

lab("trino: a program in TRINO_PREPROCESSOR does not run", async () => {
  const program = PROGRAMS.trino, file = (who) => `/tmp/prep-${who}-${++last}`;
  const [plain, door] = [file("plain"), file("door")];
  try {
    Deno.env.set("TRINO_PREPROCESSOR", `touch ${plain}; cat`);
    await askPlainly("trino", "select 1");
    ok(await isThere(program, plain), "the variable does nothing on the plain client");
    Deno.env.set("TRINO_PREPROCESSOR", `touch ${door}; cat`);
    await withDoor(
      "trino",
      program.door,
      async (ask) => same(await ask("select 1 as a"), { body: [{ a: "1" }] }),
    );
    ok(!await isThere(program, door), "the variable started a program");
  } finally {
    Deno.env.delete("TRINO_PREPROCESSOR");
  }
});

lab("mysql and mariadb: each client reads the server of the other one, and still cannot write", async () => {
  const crossed = {
    mysql: ["-h", "sievebox-lab-mariadb", "-u", "root", "-D", "shop"],
    mariadb: ["-h", "sievebox-lab-mysql", "-u", "root", "-D", "shop", "--skip-ssl-verify-server-cert"],
  };
  const limits = { mysql: ["@@max_statement_time", "55.000000"], mariadb: ["@@max_execution_time", "55000"] };
  for (const [name, options] of Object.entries(crossed)) {
    const [limit, most] = limits[name];
    await withDoor(name, options, async (ask) => {
      same(await ask(`select ${limit} as most`), { body: [{ most }] });
      const { error } = await ask("insert into t values (7, 'x')");
      ok(error?.includes("READ ONLY transaction"), `${name}: ${error}`);
    });
  }
});
