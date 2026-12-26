// Stands in for `gh` in tests (T-280.6): `gh api` for one repository, kept in a file.
//   node fakeGh.testkit.mjs <state.json> api --hostname github.com --method GET|POST <path> [--input -]
// The state: { repo, bare (where its commits are), pulls: [], signedOut, offline, fail: { "GET pulls": "HTTP 500", … }, lose: true }.
// What it was asked goes to `<state.json>.calls`, a line each: two at once that wrote the state lost each other's (T-324).
// `lose`: the pull request is made, but the answer does not arrive.
import { spawnSync } from "node:child_process";
import { appendFileSync, readFileSync, renameSync, writeFileSync } from "node:fs";

const [, , file, api, ...rest] = process.argv;
const state = JSON.parse(readFileSync(file, "utf8"));
const at = (name) => rest[rest.indexOf(name) + 1];
const method = at("--method");
const path = rest.find((x) => x.startsWith("repos/"));
const body = rest.includes("--input") ? JSON.parse(readFileSync(0, "utf8")) : undefined;
appendFileSync(`${file}.calls`, `${JSON.stringify({ method, path, ...(body ? { body } : {}), cwd: process.cwd() })}\n`);
/** Whole or not at all: another one may read it right now. */
const save = () => {
  writeFileSync(`${file}.new`, JSON.stringify(state));
  renameSync(`${file}.new`, file);
};
const end = (code, out, err) => {
  if (out) process.stdout.write(typeof out === "string" ? out : JSON.stringify(out));
  if (err) process.stderr.write(err);
  process.exit(code);
};

if (api !== "api" || at("--hostname") !== "github.com") end(2, "", "unexpected call");
if (state.signedOut) end(4, "", "To get started with GitHub CLI, please run:  gh auth login");
if (state.offline) end(1, "", "error connecting to api.github.com\ncheck your internet connection");
const compare = /\/compare\/([0-9a-f]+)\.\.\.([0-9a-f]+)/.exec(path);
const what = `${method} ${compare ? "compare" : /\/pulls/.test(path) ? "pulls" : "repo"}`;
if (state.fail?.[what]) end(1, { message: state.fail[what] }, `gh: ${state.fail[what]}`);
if (!path.startsWith(`repos/${state.repo.full_name}`)) end(1, { message: "Not Found" }, "gh: Not Found (HTTP 404)");

if (compare) {
  const git = (...args) => spawnSync("git", args, { cwd: state.bare, encoding: "utf8", windowsHide: true });
  if (compare.slice(1).some((c) => git("cat-file", "-e", c).status !== 0)) end(1, { message: "Not Found" }, "gh: Not Found (HTTP 404)");
  end(0, { behind_by: Number(git("rev-list", "--count", compare[1], `^${compare[2]}`).stdout) });
}
if (what === "GET repo") end(0, state.repo);
if (what === "GET pulls") {
  const head = new URL(`http://x/${path}`).searchParams.get("head");
  end(0, state.pulls.filter((p) => `${state.repo.full_name.split("/")[0]}:${p.head.ref}` === head));
}
if (state.pulls.some((p) => p.head.ref === body.head)) end(1, { message: "Validation Failed", errors: [{ message: `A pull request already exists for ${body.head}.` }] }, "gh: Validation Failed (HTTP 422)");
const number = state.pulls.length + 7;
const pull = { number, html_url: `https://github.com/${state.repo.full_name}/pull/${number}`, draft: body.draft, title: body.title, body: body.body, base: { ref: body.base }, head: { ref: body.head, repo: { full_name: state.repo.full_name } } };
state.pulls.push(pull);
const lost = state.lose;
delete state.lose;
save();
if (lost) {
  end(1, "", "error connecting to api.github.com");
}
end(0, pull);
