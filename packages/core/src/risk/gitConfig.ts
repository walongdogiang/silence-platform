// `git -c <key>=<value> log`: which settings may make git start another program (T-304). Git has dozens of such keys and gets new ones
// (`core.pager`, `diff.external`, `filter.<x>.clean`, `hook.<x>.command`, `include.path`), so the harmless ones are listed, not those.

/** Text settings that only change what git prints, reads or compares. */
const PLAIN_KEY = new RegExp(
  `^(?:${[
    "(?:advice|author|blame|color|column|committer|grep|http|i18n|log|pretty|safe|status|versionsort)\\..+",
    "user\\.(?:name|email)|init\\.defaultbranch|format\\.pretty|mailmap\\.(?:file|blob)|(?:branch|tag)\\.sort|gpg\\.format|apply\\.whitespace",
    "core\\.(?:abbrev|attributesfile|autocrlf|checkstat|commentchar|commentstring|eol|excludesfile|safecrlf|whitespace)",
    "diff\\.(?:algorithm|colormoved|colormovedws|dirstat|dstprefix|ignoresubmodules|orderfile|renames|srcprefix|submodule|wordregex|wserrorhighlight)",
    "(?:merge\\.conflictstyle|(?:merge|pull)\\.ff|pull\\.rebase|push\\.default)",
  ].join("|")})$`,
  "s",
);
/** A value that is no program, whatever the key is: a switch, a number, nothing, or plain `cat` and `:`. */
const PLAIN_VALUE = /^(?:|true|false|yes|no|on|off|auto|always|never|\d+[kmg]?|cat|:)$/i;
/** Lets a remote be a command: `protocol.ext.allow=always` with `ext::sh x.sh`. */
const ALLOWS_COMMANDS = /^protocol\.(?:.+\.)?allow$/;

/**
 * What the setting `kv` (`core.pager=less -R`) may start: its value, `""` when that is not known (`fromEnv`: `--config-env=<key>=<variable>`).
 * `null`: git starts nothing because of it.
 */
export function settingStarts(kv: string, fromEnv = false): string | null {
  const eq = fromEnv ? kv.lastIndexOf("=") : kv.indexOf("=");
  // `-c core.pager` alone is `true`; `-c $X` may be anything.
  if (eq < 0) return /^[\w.-]+$/.test(kv) ? null : "";
  const key = kv.slice(0, eq).toLowerCase();
  if (PLAIN_KEY.test(key)) return null;
  const value = kv.slice(eq + 1);
  if (fromEnv || (ALLOWS_COMMANDS.test(key) && !/^\s*never\s*$/i.test(value))) return "";
  return PLAIN_VALUE.test(value.trim()) ? null : value.replace(/^\s*!/, "");
}
