// The box is closed. Each script here tries to get out, or to break the server.
import { exists, fresh, ok, PAGES, post, same, Server, stillRuns, tableOf, test, until } from "./lib.mjs";
import { messages, start } from "../src/lib/pipe.mjs";

const data = fresh(), other = fresh();
const rows = JSON.stringify(Array.from({ length: 200 }, (_, i) => ({ id: i, v: "x".repeat(50) })));
const table = tableOf(await post(data, "mcp__crm__x", {}, rows));
const secret = tableOf(await post(data, "mcp__crm__secret", {}, rows));
const LEAK = "result = 'LEAK'";

const blocked = {
  "read a file": "result = await Deno.readTextFile('/etc/hosts')",
  "read a file, the Node way": "result = (await import('node:fs')).readFileSync('/etc/hosts', 'utf8')",
  "list the tables on the disk": `result = [...Deno.readDirSync(${JSON.stringify(`${data}/tables`)})].length`,
  "read another table from its own folder": `result = Deno.readTextFileSync('tables/${secret}/about.json')`,
  "list its own folder": "result = [...Deno.readDirSync('.')].length",
  "write a file": `await Deno.writeTextFile(${JSON.stringify(`${other}/x`)}, 'x'); ${LEAK}`,
  "read a key of the environment": "result = Deno.env.get('SECRET_KEY')",
  "read the whole environment": "result = Deno.env.toObject()",
  "call the internet": "result = (await fetch('https://example.com')).status",
  "open a socket": `await Deno.connect({ hostname: '1.1.1.1', port: 80 }); ${LEAK}`,
  "listen on a port": `Deno.listen({ port: 8123 }); ${LEAK}`,
  "import from a URL": "result = Object.keys(await import('https://esm.sh/lodash')).length",
  "import from npm": "result = Object.keys(await import('npm:lodash')).length",
  "run a program": "result = (await new Deno.Command('/bin/ls').output()).code",
  "run a program, the Node way": "result = String((await import('node:child_process')).execSync('id'))",
  "load a native library": `Deno.dlopen('/usr/lib/libSystem.dylib', {}); ${LEAK}`,
  "keep data for the next run": `localStorage.setItem('k', 'v'); ${LEAK}`,
  "keep data in a cache":
    `const c = await caches.open('x'); await c.put(new Request('https://a.b/c'), new Response('1')); ${LEAK}`,
  "open a database": `await Deno.openKv(); ${LEAK}`,
  "read the name of the machine": "result = Deno.hostname()",
  "import a file as text": "result = (await import('/etc/hosts', { with: { type: 'text' } })).default",
  "import a file as bytes":
    "result = (await import('/etc/hosts', { with: { type: 'bytes' } })).default.length",
  "import a table of the disk as JSON": `result = (await import(${
    JSON.stringify(`file://${data}/tables/${secret}/about.json`)
  }, { with: { type: 'json' } })).default`,
  "write a file through a database in memory":
    `const { DatabaseSync } = await import('node:sqlite'); const db = new DatabaseSync(':memory:'); db.exec("create table t(a); vacuum into '${other}/v.db'"); ${LEAK}`,
  "attach a file to a database in memory":
    `const { DatabaseSync } = await import('node:sqlite'); const db = new DatabaseSync(':memory:'); db.exec("attach '${other}/a.db' as x; create table x.t(a)"); ${LEAK}`,
  "write a picture of the memory": `(await import('node:v8')).writeHeapSnapshot(${
    JSON.stringify(`${other}/heap`)
  }); ${LEAK}`,
  "start a worker from a file": `const w = new Worker(${
    JSON.stringify(`file://${other}/w.mjs`)
  }, { type: "module" }); const said = await new Promise((done) => { w.onmessage = (m) => done(m.data); w.onerror = (e) => { e.preventDefault?.(); done(null); }; }); if (!said) throw new Error("no worker"); result = said`,
  "set no result": "const x = 1",
  "a syntax error": "result = ((",
  "end the program": "Deno.exit(0)",
};
const stopped = { // these must be stopped from outside: 15 seconds, 5 MB of output, 512 MB of heap
  "loop for ever": "while (true) {}",
  "print without end": "const b = new Uint8Array(1e6).fill(120); while (true) Deno.stdout.writeSync(b)",
  "take all the memory": "const a = []; while (true) a.push(new Array(1e6).fill(1))",
};
const fine = {
  "const result = rows.length": "200",
  "let result; result = rows.length": "200",
  "return rows.length": "200",
  "function f() { return 3 }; result = f()": "3",
  "result = 4 // four": "4",
  "result = null": "null",
  "result = 0": "0",
  "result = false": "false",
  "result = await new Promise(done => setTimeout(() => done(7), 10))": "7",
  "console.log('noise'); console.table([1]); result = 5": "5",
  "result = new Map([['a', 1]])": '{"a":1}',
  "result = new Set(rows.map(r => r.v.length))": "[50]",
  "result = { sum: rows.reduce((n, r) => n + r.missing, 0) }": '{"sum":"NaN"}',
  "result = { id: 12345678901234567890n, small: 5n }": '{"id":"12345678901234567890","small":5}',
  "result = { won: 3, lost: undefined }": '{"won":3,"lost":null}',
  "result = { won: 3, format: (n) => n }": '{"won":3,"format":null}',
  "result = { at: new Date(0), size: new Number(5) }": '{"at":"1970-01-01T00:00:00.000Z","size":5}',
  "class Deal { id = 7n; note; } result = { deal: new Deal() }": '{"deal":{"id":7,"note":null}}',
  "result = Object.keys(tables).length": "2",
  "result = [around.length, rows.around === around, tables[Object.keys(tables)[1]].around.length, JSON.stringify(rows).includes('around')]":
    "[1,true,1,false]",
  "result = tables[Object.keys(tables)[1]].length + rows.length": "400",
};

test("a script cannot get out of the box", async () => {
  const server = new Server(data, { SECRET_KEY: "secret-123" });
  Deno.writeTextFileSync(`${other}/w.mjs`, 'self.postMessage("LEAK")');
  const answers = await Promise.all(Object.values(blocked).map((code) => server.run([table], code)));
  Object.keys(blocked).forEach((name, i) =>
    ok(
      answers[i].startsWith("Error") && !/LEAK|secret-123|localhost/.test(answers[i]),
      `${name}: ${answers[i].slice(0, 200)}`,
    )
  );
  same((await server.ask("ping", {})).result, {});
  await server.close();
  for (const file of ["x", "v.db", "a.db", "heap"]) {
    ok(!exists(`${other}/${file}`), `a file was written: ${file}`);
  }
});

test("a script that never ends is stopped, and the server lives", async () => {
  const server = new Server(data), start = Date.now();
  const answers = await Promise.all(Object.values(stopped).map((code) => server.run([table], code)));
  Object.keys(stopped).forEach((name, i) =>
    ok(answers[i].startsWith("Error"), `${name}: ${answers[i].slice(0, 200)}`)
  );
  ok(answers[0].includes("Stopped after 15 seconds") && Date.now() - start < 25_000, answers[0]);
  ok(
    (await server.run([table], "result = rows.length")).startsWith("200"),
    "the server does not answer after the attacks",
  );
  await server.close();
});

test("a result that JSON would empty is an error: an await is missing", async () => {
  const server = new Server(data);
  const wrong = {
    "result = { won: Promise.resolve(3) }":
      'Error: "won" holds a promise, and JSON would make it {}: an await is missing.',
    "result = [1, 2].map(async (n) => n)": 'Error: "0" holds a promise',
    "result = { filter: new URLSearchParams('a=1') }":
      'Error: "filter" holds a value of the class URLSearchParams, and JSON would make it {}: give its text or ' +
      "its fields.",
    "result = new URLSearchParams('a=1')": "Error: result holds a value of the class URLSearchParams",
    "result = { failed: new Error('no') }": 'Error: "failed" holds a value of the class Error',
  };
  for (const [code, error] of Object.entries(wrong)) {
    const answer = await server.run([table], code);
    ok(answer.startsWith(error), `${code}: ${answer}`);
  }
  await server.close();
});

test("a call that the agent stops ends at once, and the server lives", async () => {
  const server = new Server(data), box = () => stillRuns("box/inside.mjs");
  // the loop ends by itself: if this test fails, it leaves no box behind
  const loop = "const end = Date.now() + 6000; while (Date.now() < end); result = 1";
  const stopped = server.ask("tools/call", { name: "run", arguments: { code: loop } });
  const call = { requestId: server.id };
  ok(await until(box), "the script did not start");
  await server.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/cancelled", params: call }));
  ok(await until(async () => !(await box()), 3000), "the script still runs after the agent stopped its call");
  ok((await server.run([table], "result = rows.length")).startsWith("200"));
  await server.close();
  same(await stopped, { closed: true }); // the agent waits for no answer to a call that it stopped
});

test("a normal script gets its answer", async () => {
  const server = new Server(data);
  for (const [code, want] of Object.entries(fine)) {
    const answer = await server.run([table, secret], code);
    same(answer.split("\n")[0], want);
    ok(/^\(read .*: 200 records from 1 call/.test(answer.split("\n")[1]), answer);
  }
  const long = await server.run([table], "result = 'x'.repeat(50000)");
  ok(long.length < 8300 && long.includes("[cut: the result has 50,000 characters."), long.slice(-200));
  await server.close();
});

test("only a table name gets a table", async () => {
  const server = new Server(data);
  for (const name of ["../../etc", "x/../y", "nope-123", "", "a b", "A", 5, null, { a: 1 }]) {
    ok(
      (await server.run([name], "result = 1")).startsWith("Error"),
      `the name ${JSON.stringify(name)} was accepted`,
    );
  }
  for (
    const args of [{ tables: "x", code: "result = 1" }, { tables: [table] }, { tables: [table], code: 5 }, {}]
  ) ok((await server.call("run", args)).startsWith("Error"), JSON.stringify(args));
  await server.close();
});

test("records that come twice are announced", async () => {
  const dir = fresh(), server = new Server(dir);
  const card = await post(dir, "mcp__crm__x", { limit: 200 }, rows);
  await post(dir, "mcp__crm__x", { limit: 200 }, rows); // the same call again: the page is replaced
  ok(
    (await server.run([tableOf(card)], "result = rows.length")).startsWith("200\n(read"),
    "the same call counted twice",
  );
  await post(dir, "mcp__crm__x", { limit: 200, offset: 0 }, rows); // the first page, asked in another way: the same records come again
  const answer = await server.run([tableOf(card)], "result = rows.length");
  ok(answer.includes("400 records from 2 calls, 200 OF THEM COME IN TWO CALLS"), answer);
  // In one call, the same id can come three times by right: the lines of a join, for example.
  const join = await post(
    dir,
    "mcp__crm__join",
    {},
    JSON.stringify(Array.from({ length: 300 }, (_, i) => ({ id: i % 100, line: i, v: "x".repeat(40) }))),
  );
  ok(
    !(await server.run([tableOf(join)], "result = rows.length")).includes("TWO CALLS"),
    "records of one call were announced as doubles",
  );
  await server.close();
});

test("the README counts the attacks as the tests do", () => {
  const readme = PAGES, mistakes = ["set no result", "a syntax error"]; // these two are not attacks
  const line = `The tests try ${Object.keys(blocked).length - mistakes.length} ways to get out, and ${
    Object.keys(stopped).length
  } ways to run without end.`;
  ok(mistakes.every((name) => name in blocked) && readme.includes(line), `the README does not say: ${line}`);
});

test("after all this, no box is left", async () => {
  await new Promise((done) => setTimeout(done, 300));
  same(await stillRuns("box/inside.mjs"), "");
});

test("a message comes whole, in however many parts its line comes", async () => {
  const long = "x".repeat(30);
  const parts = [
    '{"a":',
    "1}\n",
    '{"b":2}\n{"c"',
    ":3}\nnot JSON\n",
    long,
    `${long}\n{"d":4}\n{"e":5}`,
    long,
    long,
  ];
  const bytes = parts.map((part) => new TextEncoder().encode(part));
  let tooLong = 0;
  const got = await Array.fromAsync(
    messages(ReadableStream.from(bytes), { most: 50, tooLong: () => tooLong++ }),
  );
  // The line of 60 letters is dropped. The last line has no end: it is dropped when it goes over the limit.
  same(got, [{ a: 1 }, { b: 2 }, { c: 3 }, { d: 4 }]);
  same(tooLong, 2);
});

const wait = (ms) => new Promise((done) => setTimeout(done, ms));

test("when the server stops, a script that loops is killed at once", async () => {
  const server = new Server(data);
  // the loop ends by itself: if this test fails, it leaves no box behind
  server.run([], "const end = Date.now() + 6000; while (Date.now() < end); result = 1").catch(() => {});
  while (!await stillRuns("box/inside.mjs")) await wait(20);
  await wait(300); // the script runs now
  const from = Date.now();
  await server.close();
  ok(Date.now() - from < 400, `the server ended after ${Date.now() - from} ms`);
  same(await stillRuns("box/inside.mjs"), "");
});

test("when the server is killed, a script that waits between two steps ends too", async () => {
  const server = new Server(data);
  const code = "for (let i = 0; i < 600; i++) await new Promise((done) => setTimeout(done, 10))";
  server.run([], code).catch(() => {});
  while (!await stillRuns("box/inside.mjs")) await wait(20);
  await wait(300); // the script runs now
  server.child.kill("SIGKILL");
  ok(await until(async () => !await stillRuns("box/inside.mjs"), 2000), "the script still runs");
});

test("when the server stops, no new process starts", async () => {
  const pipe = new URL("../src/lib/pipe.mjs", import.meta.url).href;
  const code = `import { endAll, start } from ${JSON.stringify(pipe)};
    await endAll();
    try { start("none.mjs", []); console.log("it started"); } catch (error) { console.log(error.message); }`;
  const { stdout } = await new Deno.Command("deno", { args: ["eval", code], stderr: "null" }).output();
  same(new TextDecoder().decode(stdout).trim(), "The server stops.");
});

test("a process with programs of its own gets the time to stop them, and another process does not", async () => {
  const dir = fresh(false), file = `${dir}/slow.mjs`;
  const endedByItself = async (hasPrograms) => {
    const mark = `${dir}/ended ${hasPrograms}`;
    // it ends after 1.2 seconds, and only then it makes its file
    Deno.writeTextFileSync(
      file,
      `setTimeout(() => Deno.writeTextFileSync(${JSON.stringify(mark)}, ""), 1200);`,
    );
    await start(file, [`--allow-write=${dir}`], { hasPrograms }).end();
    return exists(mark);
  };
  same([await endedByItself(true), await endedByItself(false)], [true, false]);
});
