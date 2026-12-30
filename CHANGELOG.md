# Changelog

## [Unreleased]

## [0.7.0] - 2026-12-30

### Added

- New `sf apx agents install` command

### Changed

- `apx dead` help output is now generated from shared apx-core definitions and no longer falls back to a built-in manual steps list

### Fixed

- `apx dead --destructive-manifest` now reports the classes it leaves out of the manifest and what blocks each one, as a warning and table in human output and as `excluded` in `--json` output
- `apx dead --destructive-manifest` no longer selects a paired test when the classes it tests are left out of the manifest
- Command errors are now reported through apx-core 0.7.0's typed error helpers
- Corrected flag help text and default org handling across commands

## [0.6.1] - 2026-12-24

### Changed

- Internal maintenance and tooling updates

## [0.6.0] - 2026-12-24

### Changed

- Apex type names and prefixes with consecutive or trailing underscores (such as `Foo__Bar`, `Foo_`, and `ax_`) are now rejected. Apex does not allow them, but earlier versions accepted them

### Fixed

- `apx dead` no longer proposes deleting classes that are reached only through `PlatformEvents_Subscription__mdt`, or through an entry-point interface inherited from a parent class
- Truncated dependency data no longer lets `apx dead` delete tests that cover live classes
- A test shared by several unused classes no longer keeps them all alive
- Long object names no longer block `apx generate domain` or `apx generate unitofwork`

### Security

- Updated vulnerable dependencies in the plugin's shipped lockfile

## [0.5.2] - 2026-12-15

### Changed

- Internal maintenance and tooling updates

## [0.5.1] - 2026-12-09

### Changed

- Internal maintenance and tooling updates

## [0.5.0] - 2026-11-30

### Changed

- Upgrade to apx-core 0.4.0, Salesforce core 9, and Salesforce plugin core 13
- Install and test the plugin without GitHub Packages credentials (docs CI installs the docs site separately)
- Move end-to-end coverage to the existing sf-smoke-tests project and smoke-test the built CLI in CI
- Document the default `--api-version` used by generation commands

### Fixed

- Honor explicitly supplied artifact toggles during interactive generation
- Route dead-code warnings through the CLI warning channel using apx-core's structured report
- Check command compatibility, the generated README, and Markdown in CI

## [0.4.2] - 2026-11-29

### Added

- The docs site now publishes `llms.txt`, an index of every page for coding agents, through docs theme 0.5.0

### Changed

- Clone instructions now point at the public Syntax-Syllogism repository

### Fixed

- The README's license badge and the security policy no longer link to missing pages, and the security policy now describes apx

## [0.4.1] - 2026-11-17

### Security

- Resolved critical and high severity dependency vulnerabilities flagged by Dependabot

## [0.4.0] - 2026-10-01

### Added

- Commands now run as adapters over apx-core

### Fixed

- Fixed Node.js engine requirement to align with apx-core
- Restored apx dead output parity with apx-core 0.3.1

## [0.3.5] - 2026-09-30

### Changed

- Internal maintenance and tooling updates

## [0.3.4] - 2026-09-30

### Changed

- Internal maintenance and tooling updates

## [0.3.3] - 2026-09-30

### Changed

- Internal maintenance and tooling updates

## [0.3.2] - 2026-08-31

### Fixed

- Removed stray text accidentally inserted into the changelog by the release tool

## [0.3.1] - 2026-08-31

### Changed

- Internal maintenance and tooling updates

## [0.3.0] - 2026-08-17

### Added

- Interactive generation mode for guided Apex code generation
- Interactive mode defaults to the project's API version

## [0.2.4] - 2026-08-04

### Changed

- Internal maintenance and tooling updates

## [0.2.3] - 2026-08-04

### Changed

- Internal maintenance and tooling updates

## [0.2.0] - 2026-08-03

### Changed

- add for dependency-based Apex dead-code analysis
- resolve AT4DX bindings, entry points, test-only groups, cascades, and destructive manifests
- add regression coverage and focused agent/dead-code documentation

## [0.1.1] - 2026-07-13

### Added

- Documentation updates

## [0.1.0]

- Initial release. Extracted from `jawn`'s `aep` (Apex Enterprise Patterns) commands into a standalone plugin.
