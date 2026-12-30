---
title: Dead-code analysis
description: Find unreferenced Apex classes safely before removing them.
---

`sf apx dead` looks at the active, unmanaged Apex classes in an org and reports the ones with no known inbound references. It's for finding and reviewing candidates. It never deletes or changes anything in the org.

## Basic usage

`--target-org` and `--classes` are both required:

```bash
sf apx dead --target-org myOrg --classes
```

Use `--ignore` (repeatable) to exclude classes by name. Patterns are case-insensitive, match the whole class name, and support `*`. The command also takes `--api-version` (a connection override) and `--output-path` (default `generated-files`), the manifest folder; manifests are written under `<output-path>/dead-code/`.

## How it works

1. **Inventory.** It lists active Apex classes where `NamespacePrefix = null` and fetches their symbol tables in batches.
2. **References.** It reads `MetadataComponentDependency` to build inbound and outbound references.
3. **Bindings.** It reads these binding objects and treats any class named in a binding as live: `ApplicationFactory_ServiceBinding__mdt`, `ApplicationFactory_SelectorBinding__mdt`, `ApplicationFactory_DomainBinding__mdt`, `DomainProcessBinding__mdt`, and `PlatformEvents_Subscription__mdt`.
4. **Suppression.** It sets aside test classes and recognized entry points, including global or `@RestResource` classes, webservice methods, and members annotated with `@AuraEnabled`, `@InvocableMethod`, `@RemoteAction`, `@NamespaceAccessible`, `@InvocableVariable`, `@HttpGet`, `@HttpPost`, `@HttpPut`, `@HttpPatch`, or `@HttpDelete`. It also sets aside classes implementing `Database.Batchable`, `Database.InstallHandler`, `System.Schedulable`, `System.Queueable`, `Messaging.InboundEmailHandler`, `System.Callable`, `Process.Plugin`, `Auth.RegistrationHandler`, `Database.RaisesPlatformEvents`, `System.Comparator`, `System.Iterable`, `System.Iterator`, `Auth.SamlJitHandler`, `Auth.AuthProviderPlugin`, `Auth.ConfigurableSelfRegHandler`, `Site.UrlRewriter`, `Metadata.DeployCallback`, `Support.EmailTemplateSelector`, `QuickAction.QuickActionDefaultsHandler`, or `System.SandboxPostCopy`. Entry-point detection also checks inner classes and follows parent classes, so a class inheriting an entry point is suppressed.
5. **Rounds.** It repeatedly removes classes with no inbound references, finds orphaned dependency cycles, and groups classes referenced only by their own tests. If analysis stops at the round limit, the result sets `truncated` and warns.

Because it works in rounds, a class that only becomes unreferenced after an earlier round is reported as a cascade. Each result shows the round, the reason, the referrers, and a DI risk when a class has an interface or base class but no matching binding.

## Result buckets

- `DEAD`: no inbound references, including classes found by cascade.
- `TEST-ONLY`: referenced only by tests. Its tests appear as `TEST-OF-DEAD` when they can be removed with it.
- `TEST-OF-DEAD`: a test paired with a dead or test-only class.
- `RETAINED`: kept because its tests also cover surviving code or because dependency data for the class is incomplete.
- `SUPPRESSED`: a test, recognized entry point, or DI-bound class left out of the active graph.

Suppression always applies. `--include-suppressed` only adds the suppressed rows to human output. It doesn't make them candidates for the dead or test-only buckets or for a destructive manifest. Those rows show a `WOULD BE DEAD` value for auditing and are sorted with `yes` first.

## Destructive manifests

Add `--destructive-manifest` to write a manifest you can review under `<output-path>/dead-code/`:

```bash
sf apx dead --target-org myOrg --classes --destructive-manifest
```

It writes `destructiveChanges.xml` for the Apex classes and an empty `package.xml`. By default it includes `DEAD`, `TEST-ONLY`, and the paired `TEST-OF-DEAD` classes, excluding classes flagged with DI risk (`reason: 'di-risk'`) and anything blocked by a surviving referrer (`reason: 'referrer'`). `--dead-only` limits it to `DEAD` and requires `--destructive-manifest`. Suppressed classes are never included, whatever `--include-suppressed` says.

A class can be a finding and still be left out of the manifest. Deleting a class that something outside the manifest still references would fail the deployment, so it stays out. For example, with `--dead-only`, a dead class that only a `TEST-ONLY` class uses is excluded because that `TEST-ONLY` class isn't being deleted. A class flagged with DI risk is also excluded, and so is any class that has to be removed together with an excluded one.

The command warns about excluded classes and lists them, with the reason and what blocks each one, in an `EXCLUDED FROM MANIFEST` table. With `--json`, they're in `excluded`, an array of `{ name, reason, blockedBy }`, where `blockedBy` lists components as `{ id, name, type }`. It can be empty for a DI-risk class that nothing outside the manifest references. The array is empty when nothing was excluded, and the field is absent without `--destructive-manifest`.

With `--dry-run`, the command works out and validates the manifest paths and creates no files. Without `--destructive-manifest`, `--classes` only reports findings.

If there are no manifest members and earlier manifest files still exist, the command warns and lists their paths.

Review the XML, then deploy:

```bash
sf project deploy start --target-org myOrg \
  --manifest generated-files/dead-code/package.xml \
  --post-destructive-changes generated-files/dead-code/destructiveChanges.xml
```

## Limitations

Dependency data can't see class names held in strings, such as `Type.forName`, anonymous Apex scheduling, or your own configuration tables. If a binding object is missing, the command says so, and DI implementations may be classified as dead. Classes without symbol tables are recognized as tests by naming convention only, and can't be checked for entry-point annotations.

Always review the findings before you deploy a destructive manifest, especially cascade rounds and DI-risk rows.
