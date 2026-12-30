/** `crashdummy-docs hooks` (spec §15): the settings to paste. The tool never edits settings. */

// `|| true` and async: a missing binary or a slow run must never hold up or fail the agent.
const COMMAND = 'npx --no-install crashdummy-docs record 2>/dev/null || true';

const hook = [{ type: 'command', command: COMMAND, async: true }];

export const SETTINGS = {
  hooks: {
    PreToolUse: [{ matcher: 'Read|Skill|Agent|Task', hooks: hook }],
    UserPromptExpansion: [{ hooks: hook }],
  },
};

export const HOOKS_HELP = `Add this to .claude/settings.local.json in your repository (merge it with what is there).
crashdummy-docs never edits your settings. It needs crashdummy-docs installed, not fetched by npx.

It records which docs, skills, commands and subagents Claude Code opens: a path the audit
found, the date and the agent tool's name. The log stays in your user cache directory.

${JSON.stringify(SETTINGS, null, 2)}
`;
