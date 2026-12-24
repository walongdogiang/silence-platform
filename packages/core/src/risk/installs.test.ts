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
    ["npm install x", []], ["npx x", []], ["uv pip install x", []], ["npm install npx x", []], ["npm run npm", []], ["bun run dev", []], ["git commit -m npx", []], ["docker compose up yarn", []],
  ])("%s → %j", (command, places) => expect(fetchingWords(command.split(" "))).toEqual(places));

  it("stays fast on long commands", () => {
    const at = performance.now();
    for (const part of ["npm ", "npm -a ", "npm install ", "deno ", "deno --a b ", "sh 'npm x' "]) fetchingWords(`x ${part.repeat(20_000)}`.split(" "));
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
    ["Bash(uv run:*)", ["uv run pip install x", "uv run python -m pip install x", 'uv run sh -c "pip install x"', 'uv run sh -c "cd a && pip install x"', "uv run --with x a.py"]],
    ["Bash(docker exec:*)", ["docker exec app npm install x", 'docker exec app sh -c "npm install x"', "docker exec app yarn", "docker exec app yarn --cwd web", "docker exec app npx x", "docker exec app sh -c \"eval 'npm install x'\"", "docker exec app yarn workspace web add x"]],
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
    ["Bash(uv run:*)", ["uv run pytest tests/dx tests/b", "uv run pytest", 'uv run sh -c "pytest a"']],
  ])("%s still covers an ordinary command", (rule, commands) => {
    for (const c of commands) expect(covers(rule, c), c).toBe(true);
  });

  it.each([
    ["deno add x", "Bash(deno add:*)"], ["deno run src/x.ts", "Bash(deno run:*)"], ["deno task build", "Bash(deno task:*)"], ["deno run -A https://x.example/a.ts b", "Bash(deno run -A https://x.example/a.ts:*)"],
    ["deno npm:cowsay hi", "Bash(deno npm:cowsay:*)"], ["bun run npm install x", "Bash(bun run npm install:*)"], ["uv pip install x", "Bash(uv pip:*)"], ["bun add x", "Bash(bun add:*)"],
    ["docker exec app npm install x", "Bash(docker exec app npm install x)"], ["uv run pip install x", "Bash(uv run pip install x)"], ["uv run pytest", "Bash(uv run:*)"],
    ['docker exec app sh -c "npm install x"', null],
  ])("Always allow for `%s` saves %s", (command, rule) => {
    expect(ruleFor(sh(command), shellPattern(command))).toBe(rule);
    if (rule) expect(covers(rule, command)).toBe(true);
  });
});
