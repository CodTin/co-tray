# Workflow skills

Use this when a workflow skill is missing or differs between worktrees. CoTray keeps the installed skills and the machine's full `skills-lock.json` local. The recipe pins the seven shared skills to the same [mattpocock/skills revision](https://github.com/mattpocock/skills/tree/349eb107553f051004ac8fb48323ba4e0e804193).

Run from the worktree root in a POSIX shell. The default compares every skill directory, including its references, with a temporary checkout. Change `mode=check` to `mode=install` to copy missing directories. Existing directories and symlinks are preserved.

```sh
(
  set -eu
  mode=check
  revision=349eb107553f051004ac8fb48323ba4e0e804193
  source_dir=$(mktemp -d)
  trap 'rm -rf "$source_dir"' EXIT
  git -C "$source_dir" init -q
  git -C "$source_dir" fetch -q --depth=1 https://github.com/mattpocock/skills.git "$revision"
  git -C "$source_dir" checkout -q --detach "$revision"

  result=0
  for skill in engineering/implement-spec engineering/implement engineering/tdd \
    engineering/code-review engineering/retro productivity/writing-for-agents engineering/pr
  do
    src="$source_dir/skills/$skill"
    dest=".agents/skills/${skill##*/}"
    if [ ! -e "$dest" ] && [ ! -L "$dest" ] && [ "$mode" = install ]; then
      mkdir -p .agents/skills
      cp -R "$src" "$dest"
    fi
    diff -qr "$src" "$dest" || result=1
  done
  exit "$result"
)
```

Exit status zero means all seven copies match. Review differences before replacing local customizations. Reload the agent session after installation.
