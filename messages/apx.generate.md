# summary

Generate multiple AEP artifact groups in one command run.

# description

Builds selector/domain/unit-of-work plans from one SObject describe and writes all selected outputs in a single manifest.

# errorNothingSelected

Select at least one artifact group: --selector, --domain, or --unit-of-work.

# examples

- Generate selector, domain, and unit-of-work in AT4DX style:

  <%= config.bin %> <%= command.id %> --target-org myOrg --sobject Account --selector --domain --unit-of-work --at4dx
