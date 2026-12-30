---
name: apx
description: Generate Apex Enterprise Patterns (AT4DX/fflib) code and analyze unreferenced Apex classes with sf apx.
---

# apx

Use `sf apx` to scaffold Apex Enterprise Patterns (AT4DX or fflib) artifacts and to identify unreferenced Apex classes in a Salesforce org.

## Choose the right command

### Aggregate generation (single SObject describe)

- `sf apx generate` — builds selector, domain, and/or unit-of-work plans from one SObject describe.
  Pass at least one of `--selector`, `--domain`, or `--unit-of-work`, plus exactly one flavor (`--at4dx` or `--fflib`).

```bash
sf apx generate --target-org myOrg --sobject Account --selector --domain --unit-of-work --at4dx --dry-run
```

### Individual generators

Describe-backed commands (require exactly one of `--at4dx` or `--fflib`; accept optional `--target-org` and default to the configured default org when omitted):

- `sf apx generate domain` — domain classes, tests, triggers, and metadata for an SObject.
- `sf apx generate selector` — selector classes, tests, and metadata for an SObject.
- `sf apx generate unitofwork` — AT4DX unit-of-work binding metadata, or an fflib `Application.cls` snippet printed as `manualSteps` (no binding file written).

```bash
sf apx generate domain --target-org myOrg --sobject Account --at4dx --dry-run
sf apx generate selector --target-org myOrg --sobject Property__c --fflib --prefix foobar --dry-run
sf apx generate unitofwork --target-org myOrg --sobject Account --at4dx --binding-sequence 1000.0 --dry-run
```

Service generator (no SObject describe; optional `--target-org`; API version precedence is `--api-version`, then the org connection version, then `60.0`):

- `sf apx generate service` — facade, interface, and implementation classes using `--service-basename` verbatim (not pluralized). Requires `--at4dx` or `--fflib`.

```bash
sf apx generate service --service-basename LimitMonitors --at4dx --api-version 62.0 --dry-run
```

Offline AT4DX-only generators (no org connection and no flavor flags):

- `sf apx generate action` — domain-process action class, test, and `DomainProcessBinding` metadata (`--order` defaults to `10.2`; `--api-version` defaults to `60.0`).
- `sf apx generate criteria` — domain-process criteria class, test, and `DomainProcessBinding` metadata (`--order` defaults to `10.1`; `--api-version` defaults to `60.0`).
- `sf apx generate selector method` — selector method-injection class and test (`--api-version` defaults to `60.0`).
- `sf apx generate selector field-injection` — `FieldSet` and `SelectorConfig_FieldSetInclusion` binding (no `--api-version` flag).

```bash
sf apx generate action -s Account -c DefaultAccountSloganBasedOnNameAction --dry-run
sf apx generate criteria -s Account -c AccountNameContainsFishCriteria --order 10.2 --process-name FishCompanySlogans --dry-run
sf apx generate selector method -s Account -c SelectBySloganMethod --sobject-selector-class-name AccountsSelector --dry-run
sf apx generate selector field-injection -s Account --fields Name,Industry --dry-run
```

## Project and class placement

- `--output-path` / `-p`: destination relative to the Salesforce project root (default: `generated-files`).
- `--prefix`: upper-cased and joined with `_` (for example, `--prefix foobar` on `Property__c` produces `FOOBAR_Properties` and `FOOBAR_IProperties`). An existing matching leading prefix on the SObject name is stripped first.
- Domain and selector names strip `__c` and underscores and pluralize the base name. Service names keep `--service-basename` as supplied. Test classes append `Test` and are shortened to stay within Apex's 40-character limit.
- `--binding-sequence` / `-b`: AT4DX unit-of-work binding order (default: `1000.0`). Lower values bind first.
- `--api-version` / `-a`: sets `apiVersion` in generated metadata. Non-interactive runs do not fall back to `sfdx-project.json`'s `sourceApiVersion`.

## Workflow flags and reviewing changes

- Always run `--dry-run` (ideally with `--json`) first in existing projects. Without `--dry-run`, existing files at planned paths are overwritten silently; there is no `--no-overwrite` flag.
- Generation JSON returns `{ baseDir, created, skipped, wouldCreate? }`. `unitofwork --fflib` adds `manualSteps` containing the `Application.cls` snippet; aggregate `generate --fflib --unit-of-work` prints the snippet but omits `manualSteps` in JSON.
- `-i` / `--interactive` prompts for missing flags in a TTY and prefills API version from `sourceApiVersion`. In non-interactive agent runs, pass flags explicitly instead of `-i`.
- After generation, review:
  - `git status` and `git diff` for overwritten or unexpected files.
  - Default binding fields printed for `action`, `criteria`, and `selector field-injection`.
  - Any `manualSteps` snippet printed for `unitofwork --fflib`.
  - Typos in `--fields` for `selector field-injection` (not validated against a describe).

## Dead-code analysis (`sf apx dead`)

`sf apx dead` reads active unmanaged Apex classes and `MetadataComponentDependency` data. It never modifies or deletes anything in the org.

```bash
# Audit unreferenced classes (report only)
sf apx dead --target-org myOrg --classes

# Include suppressed entry points, tests, and DI-bound classes (audit only)
sf apx dead --target-org myOrg --classes --include-suppressed

# Exclude classes by case-insensitive whole-name wildcard pattern
sf apx dead --target-org myOrg --classes --ignore "Legacy*" --ignore "*Mock"

# Preview destructive manifest paths without writing files
sf apx dead --target-org myOrg --classes --destructive-manifest --dry-run

# Write destructive-changes manifest under <output-path>/dead-code/
sf apx dead --target-org myOrg --classes --destructive-manifest

# Restrict the manifest to DEAD classes only (excludes test-only groups)
sf apx dead --target-org myOrg --classes --destructive-manifest --dead-only
```

Before deploying a destructive manifest:

- Inspect buckets (`DEAD`, `TEST-ONLY`, `TEST-OF-DEAD`, `RETAINED`, `SUPPRESSED`) and cascade rounds.
- Check `excluded` (in `--json`) or the `EXCLUDED FROM MANIFEST` table for `di-risk` and `referrer` blocks.
- Check for `truncated` warnings if analysis stopped at the round limit.
- Remember dependency blind spots: `Type.forName`, anonymous Apex scheduling, and custom config tables are invisible. Missing binding objects can cause DI implementations to look dead.
- Review `package.xml` and `destructiveChanges.xml`, then deploy manually with:

```bash
sf project deploy start --target-org myOrg \
  --manifest generated-files/dead-code/package.xml \
  --post-destructive-changes generated-files/dead-code/destructiveChanges.xml
```

## Common errors

- **Flavor mismatch**: `generate`, `domain`, `selector`, `service`, and `unitofwork` require exactly one of `--at4dx` or `--fflib`.
- **No layer selected**: `sf apx generate` requires at least one of `--selector`, `--domain`, or `--unit-of-work`.
- **Non-TTY interactive mode**: `-i` fails outside an interactive terminal; pass explicit flags.
- **Invalid `--order` or long binding name**: `--order` must match decimal format (such as `10.1` or `10.2`), and `DomainProcessBinding` / field-set names cannot exceed 40 characters.
- **Org or describe errors**: check `--target-org` auth and SObject API name spelling (`NOT_FOUND` indicates an unknown or inaccessible SObject).
- **Duplicate output paths**: apx aborts before writing if two planned artifacts target the same file.
