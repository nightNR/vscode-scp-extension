package org.sphereserver.scp;

import org.jetbrains.annotations.NotNull;
import org.jetbrains.plugins.textmate.api.TextMateBundleProvider;

import java.nio.file.Path;
import java.util.List;

/** Registers the grammar that the VS Code extension uses too. */
public final class ScpBundleProvider implements TextMateBundleProvider {
    @Override
    public @NotNull List<PluginBundle> getBundles() {
        Path bundle = ScpFiles.inPlugin("bundles/scp");
        return bundle == null ? List.of() : List.of(new PluginBundle("SphereScript", bundle));
    }
}
