# Skills

This folder holds agent skills for Hero Browser.

| Skill | What it does |
|---|---|
| [`hero-browser`](hero-browser/SKILL.md) | Teaches an agent when to use Hero and how: the task loop, stop on CAPTCHA, how to read a page, presets and error recovery |

## What a skill is

A skill is a folder. The only required file is `SKILL.md`: YAML frontmatter on top, instructions in Markdown below. An agent reads the frontmatter at startup and loads the rest only when the request matches.

```text
hero-browser/
├── SKILL.md                      required: name, description, instructions
└── references/                   optional: longer notes the agent opens on demand
    ├── tool-catalog.md
    ├── recipes.md
    └── troubleshooting.md
```

The frontmatter needs two fields:

- `name`: lowercase letters, digits and hyphens. It **must equal the folder name** (`hero-browser`), or the skill does not load.
- `description`: what it does and when to use it. This is the text the agent matches against the user's request, so include the phrases a user would actually say.

`when_to_use` is optional and adds trigger rules. Agents that do not know a field ignore it, so the skill still works everywhere.

A skill is **instructions, not software**. This one does not contain Hero. The user installs Hero and registers its MCP server first ([docs/INSTALL.md](../docs/INSTALL.md)); the skill makes the agent use it well.

## Use it yourself

Copy `skills/hero-browser` into the agent's skills directory, for example `~/.claude/skills/hero-browser` for Claude Code. See step 7 of [docs/INSTALL.md](../docs/INSTALL.md).

## Build a zip

```sh
npm run skill:pack
```

This checks that `name:` matches the folder and writes `dist-skill/hero-browser.zip` with one top-level folder. The archive is built in plain Node, so no zip tool is needed. `dist-skill/` is git-ignored.

## Publishing on a marketplace

Marketplaces such as [Agensi](https://www.agensi.io/sell) accept a ZIP of the skill folder. Their usual flow: upload the zip, set a price (or list it free), pass an automated security scan and a review.

Before you submit:

1. Read the marketplace's current terms. Prices, fees and review rules change.
2. Keep the skill honest. It must do what the listing says, with no hidden network calls and no obfuscated code. This skill has no scripts at all.
3. Say plainly in the listing that Hero Browser is a separate app the buyer installs themselves (free for personal use, commercial license for business use, see [LICENSE](../LICENSE)), and link the install guide.
4. Test it in a fresh agent session with the skill installed and Hero running (step 5 of the install guide).
5. The copy in this repository is covered by the repository [LICENSE](../LICENSE) and is publicly readable. If you sell a paid version, keep the paid extras (premium recipes) out of the public repository, or buyers can read them for free.
6. Sell the know-how, not the app: the loop, the recovery table, the recipes. Add recipes for the sites your buyers care about to make it worth paying for.
