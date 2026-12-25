// Installs and code from the network inside another command (T-316): which words an allow rule has to spell, and which rules cover what.
import os from "node:os";
import { describe, expect, it } from "vitest";
import { toToolCall } from "../backends/claude/toolMap.js";
import { parseRule, ruleFor, ruleMatches } from "../permissions/rules.js";
import { shellPattern } from "./classify.js";
import { fetchingWords } from "./installs.js";

const sh = (command: string) => toToolCall({ toolName: "Bash", input: { command }, toolUseId: "t", cwd: os.tmpdir() });
const covers = (rule: string, command: string) => ruleMatches(parseRule(rule, "allow", "user")!, sh(command));

describe("fetchingWords", () => {
  it.each([
    ["bun run npm install x", [2, 3]], ["python -m pip install x", [2, 3]], ["python -mpip install x", [1, 2]], ["bun add x", [0, 1]], ["deno run -A npm:x a", [3]],
    ["bun run npm --prefix sub install x", [2, 5]], ["uv run npx x", [2]], ["bun run yarn", [2]], ["CI=1 bun run npm ci", [3, 4]], ["deno outdated --update", [0, 1, 2]],
    ["ruby -S gem install x", [2, 3]], ["python -m conda env create", [2, 3, 4]], ["uv run -p 3.12 https://x/a.py b", [4]], ["uv run -qw x a.py", [2]], ["uv run --with x https://x/a.py", [0, 1, 2, 4]], ["go run -mod=mod x.example/a b", [3]], ["go run -race x@latest b@c", [3]],
    ["uv run a.py https://x", []], ["go run ./a b@c", []], ["gem install x", []], ["conda env create", []],
    ["npm install x", []], ["npx x", []], ["uv pip install x", []], ["npm install npx x", []], ["npm run npm", []], ["npm run bundle", []], ["npm run build --out bundle", []], ["bun run bundle --minify", []], ["ruby -S bundle", [2]], ["bun run dev", []], ["git commit -m npx", []], ["docker compose up yarn", []],
  ])("%s → %j", (command, places) => expect(fetchingWords(command.split(" "))).toEqual(places));

  it("stays fast on long commands", () => {
    const at = performance.now();
    for (const part of ["npm ", "npm -a ", "npm install ", "deno ", "deno --a b ", "sh 'npm x' "]) fetchingWords(`x ${part.repeat(20_000)}`.split(" "));
    expect(performance.now() - at).toBeLessThan(5000);
  });

  it("stays fast on long uv, go and ruby commands (T-322)", () => {
    const at = performance.now();
    for (const part of ["uv --a run ", "uv run --a https://x ", "go run -a ", "ruby -S gem "]) fetchingWords(`x ${part.repeat(4000)}`.split(" "));
    expect(performance.now() - at).toBeLessThan(5000);
  });
});

describe("an allow rule and an install inside the command (T-316)", () => {
  it.each([
    ["Bash(bun run:*)", ["bun run npm install x", "bun run npm i", "bun run npm --prefix sub install x", "bun run n\\pm install x", "bun run timeout 5 npm install x", "bun run npx cowsay", "bun run pnpm dlx x", "bun run yarn", "bun run yarn --frozen-lockfile", "bun run deno run npm:x", "timeout 5 bun run npm install x", "bun run dev && bun run npm install x", "bun run npm --registry e --prefix a --loglevel error --cache c --userconfig u install evil", "bun run yarn workspace a add x", "bun run pnpm recursive add x", "bun run yarnpkg add x", "bun run yarn --cwd sub", "bun run pnpm recursive --filter a add x", "bun run yarn workspaces foreach --from a add x", 'bun run env -S "npm install x"', "bash -lc 'bun run npm install x'"]],
    ["Bash(bun run *)", ["bun run npm install x"]],
    ["Bash(bun:*)", ["bun add x", "bun install", "bun x cowsay", "bun --cwd sub add x", "bun run npm install x"]],
    ["Bash(python:*)", ["python -m pip install x", "python -mpip install x", "python -Im pip install x", "python -m pip.__main__ install x", "python -m pip --proxy p install x", "python -m cProfile -m pip install x", "python -m pip download x", "python -m uv sync", "python -m pipx run x"]],
    ["Bash(python -m pip:*)", ["python -m pip install x"]],
    ["Bash(npx concurrently:*)", ['npx concurrently "npm install x"']],
    ["Bash(cross-env:*)", ["cross-env npx x"]],
    ["Bash(deno:*)", ["deno --config a --log-level info --aa b --bb c --dd d add x", "deno add x", "deno install", "deno run https://x.example/a.ts", "deno run -A npm:x", "deno npm:x", "deno x cowsay"]],
    ["Bash(deno run:*)", ["deno run npm:x", "deno run https://x.example/a.ts"]],
    ["Bash(deno run https://x.example/a.ts:*)", ["deno run https://x.example/b.ts"]],
    ["Bash(deno outdated:*)", ["deno outdated --update"]],
    ["Bash(uv run:*)", ["uv run pip install x", "uv run python -m pip install x", 'uv run sh -c "pip install x"', 'uv run sh -c "cd a && pip install x"', "uv run --with x a.py", "uv run https://x.example/a.py", "uv run --python 3.12 HTTPS://x.example/a.py", "uv run --no-group dev https://x.example/a.py", "uv run --script https://x.example/a.py", "uv run -- https://x.example/a.py", "uv run --dev -p 3.12 https://x.example/a.py", "uv run --pre -w x a.py", "uv run --not-known --extra a https://x.example/a.py", "uv run h\\ttps://x.example/a.py", "uv run -w x a.py", "uv run -wx a.py", "uv run --index=https://x.example a.py", "uv run -m pipenv install x", "uv run go run x@latest", "uv run a.py && uv run https://x.example/a.py", "timeout 5 uv run https://x.example/a.py"]],
    ["Bash(uv:*)", ["uv run https://x.example/a.py", "uv --directory run run https://x.example/a.py", "uv --directory a --cache-dir b --color never --python-preference x --config-file y run https://x.example/a.py"]],
    ["Bash(uv run https://x.example/a.py:*)", ["uv run https://x.example/b.py"]],
    ["Bash(uv run --with x:*)", ["uv run --with x https://x.example/a.py", "uv run --with x --with y a.py"]],
    ["Bash(go run:*)", ["go run x.example/a@latest", "go run -tags y -race x.example/a@v1.0.0 b", "go run -C sub x.example/a@latest", "go run -mod=mod x.example/a", "go run -mod mod x.example/a", 'go run "x.example/a@latest"']],
    ["Bash(go:*)", ["go run x.example/a@latest"]],
    ["Bash(ruby:*)", ["ruby -S gem install x", "ruby -S gem3.2 i x", "ruby -S gem ex x", "ruby -S gem fet x", "ruby -S gem f x", "ruby -S bundle install", "ruby -S bundler add x", "ruby -S bundle", "ruby -S bundle exec gem install x"]],
    ["Bash(python:*)", ["python -m pdm add x", "python -m hatch run x", "python -m pip._internal install x", "python -m pipenv.patched.pip install x", "python -m conda_env create"]],
    ["Bash(python -m conda:*)", ["python -m conda install x", "python -m conda env update"]],
    ["Bash(conda run:*)", ["conda run -n e pip install x"]],
    ["Bash(docker exec:*)", ["docker exec app npm install x", 'docker exec app sh -c "npm install x"', "docker exec app yarn", "docker exec app yarn --cwd web", "docker exec app npx x", "docker exec app sh -c \"eval 'npm install x'\"", "docker exec app yarn workspace web add x", "docker exec app conda install x", "docker exec app mamba install x", "docker exec app pipenv install"]],
    ["Bash(pnpm exec:*)", ["pnpm exec npm install x", 'pnpm exec -c "npm install x"']],
    ["Bash(npx:*)", ["npx npm install x", 'npx -c "npm install x"', 'npx --call="npm install x"']],
    ["Bash(bun x:*)", ["bun x dotenv npm install x", "bun x npm@latest install x", "bun x pnpm@9.1.0 add x"]],
  ])("%s does not cover it", (rule, commands) => {
    for (const c of commands) expect(covers(rule, c), c).toBe(false);
  });

  it.each([
    ["Bash(bun run npm install:*)", ["bun run npm install x", "bun run npm install -D x y"]],
    ["Bash(bun run npm *)", ["bun run npm test"]],
    ["Bash(bun run npm install x)", ["bun run npm install x"]],
    ["Bash(python -m pip install:*)", ["python -m pip install x"]],
    ["Bash(bun add:*)", ["bun add x"]],
    ["Bash(bun x:*)", ["bun x cowsay"]],
    ["Bash(deno add:*)", ["deno add npm:x"]],
    ["Bash(deno run https://x.example/*)", ["deno run https://x.example/a.ts"]],
    ["Bash(uv pip:*)", ["uv pip install x"]],
    ["Bash(npm:*)", ["npm install x", "npm ci", "npm install npx", "npm run build"]],
    ["Bash(npx cowsay:*)", ["npx cowsay hi"]],
    ["Bash(uv run https://x.example/a.py)", ["uv run https://x.example/a.py"]],
    ["Bash(uv run https://x.example/*)", ["uv run https://x.example/a.py"]],
    ["Bash(uv run -w x a.py)", ["uv run -w x a.py"]],
    ["Bash(go run x.example/a@latest:*)", ["go run x.example/a@latest b"]],
    ["Bash(python -m pipenv install:*)", ["python -m pipenv install x"]],
    ["Bash(ruby -S gem install:*)", ["ruby -S gem install x"]],
    ["Bash(pipenv:*)", ["pipenv install x"]],
    ["Bash(conda:*)", ["conda install x"]],
    ["Bash(gem:*)", ["gem install x"]],
    ["Bash", ["bun run npm install x", "npm install x"]],
    ["Bash(*)", ["bun run npm install x"]],
  ])("%s covers it", (rule, commands) => {
    for (const c of commands) expect(covers(rule, c), c).toBe(true);
  });

  it.each([
    ["Bash(bun run:*)", ["bun run dev", "bun run npm test", "bun run npm run build", "bun run pnpm lint", "bun run src/x.ts npm", "bun run npm ls", "bun run cargo doc"]],
    ["Bash(python:*)", ["python calc.py", "python -m pytest", "python -m pip list", "python -m poetry run pytest", "python -m json.tool a"]],
    ["Bash(deno:*)", ["deno run src/x.ts", "deno task build", "deno run a.ts https://x.example", "deno test"]],
    ["Bash(git commit:*)", ['git commit -m "run npm install x"', "git commit -m npx", 'git commit -m "sh: npm install x"']],
    ["Bash(docker compose:*)", ["docker compose up yarn", "docker compose logs npm"]],
    ["Bash(pnpm:*)", ["pnpm --filter dx build", "pnpm --a b --c d --e f --g h --i j --k l build"]],
    ["Bash(rg:*)", ["rg constructor src", "rg __proto__ toString"]],
    ["Bash(git merge:*)", ["git merge dx --no-ff"]],
    ["Bash(docker logs:*)", ["docker logs npx --tail 5"]],
    ["Bash(uv run:*)", ["uv run pytest tests/dx tests/b", "uv run pytest", 'uv run sh -c "pytest a"', "uv run a.py", "uv run a.py https://x.example", "uv run -p 3.12 --env-file .env a.py --url https://x.example", "uv run -p3.12 a.py https://x.example", "uv run mkdocs serve -w docs", "uv run -m app https://x.example", "uv run -- a.py https://x.example", "uv run --inexact gunicorn -w 4 app:app", "uv run --dev a.py https://x.example", "uv run --no-frozen a.py https://x.example"]],
    ["Bash(go run:*)", ["go run .", "go run ./cmd/a", "go run a.go b.go", "go run ./cmd me@x.example", "go run -race -ldflags '-X main.v=a@b' ./cmd", "go run a@b.go", "go run -tags y ./cmd a@b", "go run -mod=mod ./cmd", "go run -mod=mod ../cmd", "go run -mod=vendor x.example/a"]],
    ["Bash(ruby:*)", ["ruby x.rb", "ruby -S gem list", "ruby -S bundle list", "ruby -S rake install", "ruby x.rb -S gem"]],
    ["Bash(python:*)", ["python -m conda list", "python -m pipenv graph"]],
  ])("%s still covers an ordinary command", (rule, commands) => {
    for (const c of commands) expect(covers(rule, c), c).toBe(true);
  });

  it.each([
    ["deno add x", "Bash(deno add:*)"], ["deno run src/x.ts", "Bash(deno run:*)"], ["deno task build", "Bash(deno task:*)"], ["deno run -A https://x.example/a.ts b", "Bash(deno run -A https://x.example/a.ts:*)"],
    ["deno npm:cowsay hi", "Bash(deno npm:cowsay:*)"], ["bun run npm install x", "Bash(bun run npm install:*)"], ["uv pip install x", "Bash(uv pip:*)"], ["bun add x", "Bash(bun add:*)"],
    ["docker exec app npm install x", "Bash(docker exec app npm install x)"], ["uv run pip install x", "Bash(uv run pip install x)"], ["uv run pytest", "Bash(uv run:*)"],
    ["uv run https://x.example/a.py b", "Bash(uv run https://x.example/a.py:*)"], ["uv run -w x a.py", "Bash(uv run -w x a.py)"], ["go run x.example/a@latest b", "Bash(go run x.example/a@latest:*)"], ["go run ./cmd", "Bash(go run:*)"],
    ["python -m pipenv install x", "Bash(python -m pipenv install:*)"], ["conda install x", "Bash(conda install:*)"], ["conda env list", "Bash(conda env list:*)"], ["uv run --dev -p 3.12 https://x.example/a.py", "Bash(uv run --dev -p 3.12 https://x.example/a.py:*)"], ["ruby -S gem install x", "Bash(ruby -S gem install x)"], ["ruby x.rb", "Bash(ruby:*)"],
    ['docker exec app sh -c "npm install x"', null],
  ])("Always allow for `%s` saves %s", (command, rule) => {
    expect(ruleFor(sh(command), shellPattern(command))).toBe(rule);
    if (rule) expect(covers(rule, command)).toBe(true);
  });
});
