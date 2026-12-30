# summary

Find Apex classes in an org that nothing references.

# description

Uses the Tooling API Dependency API (MetadataComponentDependency) to find unmanaged Apex
classes with no inbound metadata references.

Binding objects are resolved: classes named in
%s are treated as live, because nothing references an
injected implementation directly. Implementations with no binding are still reported,
which is usually what you are looking for.

Analysis repeats over the surviving graph until nothing new becomes dead, so an entire
abandoned subsystem is found in one run; the round each class was found in is reported.

Classes referenced only by their own tests are paired with those tests so both are removed
together. When a test also covers surviving code, the class and its test are both retained
and reported, because removing the class without its test would break the deployment.

Test classes and recognized entry points are suppressed by default. Entry points include
@RestResource and global classes, webservice methods, and members annotated with
%s.
Classes implementing %s
are also suppressed. Entry-point detection also checks inner classes and follows parent
classes, so a class inheriting an entry point is suppressed.

Class names held as strings outside the known binding objects -- Type.forName,
System.schedule from anonymous Apex, bespoke config tables -- remain invisible. Always
review results before deploying a destructive change.

# examples

- List classes nothing references:

  <%= config.bin %> <%= command.id %> --target-org myOrg --classes

- Include suppressed entry points and DI-bound classes in the report:

  <%= config.bin %> <%= command.id %> --target-org myOrg --classes --include-suppressed

- Write a destructive manifest for the dead classes and their tests:

  <%= config.bin %> <%= command.id %> --target-org myOrg --classes --destructive-manifest

- Write a manifest for unreferenced classes only, excluding test-only groups:

  <%= config.bin %> <%= command.id %> --target-org myOrg --classes --destructive-manifest --dead-only
