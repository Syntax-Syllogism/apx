# summary

Install the apx usage block in AGENTS.md and the apx skill into the current project.

# description

Adds or updates the managed apx usage block in AGENTS.md in the current working directory and installs the bundled apx agent skill via npx skills. Does not require org authentication, metadata lookup, or interactive generator prompts.

# flags.agent.summary

Agent ID to pass to the skills CLI (for example, codex or claude-code).

# flags.yes.summary

Skip interactive prompts in the skills CLI.

# examples

- Install interactively in the current project:

  <%= config.bin %> <%= command.id %>

- Install unattended for a specific agent:

  <%= config.bin %> <%= command.id %> --agent codex --yes

- Install for another project directory:

  cd /path/to/project && <%= config.bin %> <%= command.id %> --agent claude-code --yes
