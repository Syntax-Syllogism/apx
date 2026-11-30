# summary

Generate an AT4DX domain-process action class, test, and binding metadata.

# description

Creates offline action scaffolding and a DomainProcessBinding record without requiring an org connection.

# examples

- Generate action artifacts with defaults:

  <%= config.bin %> <%= command.id %> -s Account -c DefaultAccountSloganBasedOnNameAction
