---
title: APX documentation
description: Guides for generating Apex Enterprise Patterns code and analyzing dead Apex classes.
---

APX is a Salesforce CLI plugin. It generates Apex Enterprise Patterns code (fflib and AT4DX) and finds Apex classes that nothing references.

## Guides

- [Getting started](getting-started.md): install APX, generate your first Domain, Selector, Service, or Unit of Work, and set up coding-agent guidance.
- [Interactive generation](interactive-mode.md): use guided prompts, review the values, and confirm before anything is written.
- [Command details](command-details.md): flavors, naming, binding metadata, and dry runs.
- [CLI reference](cli-reference.md): every command with its usage, flags, and examples.
- [Dead-code analysis](dead-code.md): review unreferenced classes and build a safe destructive manifest.
- [Architecture](architecture.md): contributor guidance on the plugin/core boundary and compatibility checks.

For every flag, see the [CLI reference](cli-reference.md) or run a command with `--help`.
